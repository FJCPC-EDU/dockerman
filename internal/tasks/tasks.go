package tasks

import (
	"context"
	"fmt"
	"log"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/notify"
	"dockerman/internal/store"
)

// Exec is the shared business logic for manual and scheduled runs.
type Exec interface {
	Execute(ctx context.Context, runID int64, kind, target, options string, emit func(string)) error
}

type schedule struct{ cron, tz string }

// Share scans only within one reload. A slow reload can cross a minute boundary.
type scheduleTimes map[schedule]time.Time

func (times scheduleTimes) next(s schedule, now time.Time) time.Time {
	if next, ok := times[s]; ok && (next.IsZero() || next.After(now)) {
		return next
	}
	next, _ := Next(s.cron, s.tz, now)
	times[s] = next
	return next
}

type Manager struct {
	db      *store.DB
	exec    Exec
	notify  *notify.Manager
	mu      sync.Mutex
	locks   map[string]bool
	timers  map[int64]*time.Timer
	wanted  map[int64]schedule
	running map[int64]context.CancelFunc
	workers sync.WaitGroup
	ctx     context.Context
	cancel  context.CancelFunc
}

func New(db *store.DB, exec Exec, n *notify.Manager) *Manager {
	ctx, cancel := context.WithCancel(context.Background())
	return &Manager{db: db, exec: exec, notify: n, locks: map[string]bool{}, timers: map[int64]*time.Timer{}, wanted: map[int64]schedule{}, running: map[int64]context.CancelFunc{}, ctx: ctx, cancel: cancel}
}

// Start recovers valid schedules after restart; missed runs are NOT backfilled.
func (m *Manager) Start() {
	n, err := m.db.InterruptRunning(context.Background())
	if err != nil {
		log.Printf("mark interrupted runs: %v", err)
	} else if n > 0 {
		log.Printf("marked %d orphaned runs as interrupted (not success)", n)
	}
	m.Reload()
	go m.ticker()
}

func (m *Manager) Stop() {
	m.cancel()
	m.mu.Lock()
	for id, timer := range m.timers {
		timer.Stop()
		delete(m.timers, id)
		delete(m.wanted, id)
	}
	m.mu.Unlock()
	m.workers.Wait()
}

func (m *Manager) ticker() {
	t := time.NewTicker(20 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-m.ctx.Done():
			return
		case <-t.C:
			m.Reload()
		}
	}
}

// Reload reconciles timers by schedule, without replacing a due timer before it fires.
func (m *Manager) Reload() {
	list, err := m.db.Tasks(m.ctx)
	if err != nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.ctx.Err() != nil {
		return
	}
	valid := make(map[int64]bool, len(list))
	upcoming := make(scheduleTimes)
	for _, t := range list {
		if !t.Enabled {
			continue
		}
		want := schedule{t.Cron, t.TZ}
		old := m.timers[t.ID]
		if old != nil && m.wanted[t.ID] == want {
			valid[t.ID] = true
			continue
		}
		next := upcoming.next(want, time.Now())
		if next.IsZero() {
			continue
		}
		valid[t.ID] = true
		if old != nil {
			old.Stop()
		}
		id, cron, tz := t.ID, t.Cron, t.TZ
		var timer *time.Timer
		timer = time.AfterFunc(time.Until(next), func() {
			m.mu.Lock()
			if m.timers[id] != timer {
				m.mu.Unlock()
				return
			}
			delete(m.timers, id)
			delete(m.wanted, id)
			m.mu.Unlock()
			m.trigger(id, cron, tz)
			m.Reload()
		})
		m.wanted[id], m.timers[id] = want, timer
	}
	for id, timer := range m.timers {
		if !valid[id] {
			timer.Stop()
			delete(m.timers, id)
			delete(m.wanted, id)
		}
	}
}

func (m *Manager) trigger(id int64, cron, tz string) {
	t, err := m.db.Task(m.ctx, id)
	if err != nil || !t.Enabled || t.Cron != cron || t.TZ != tz {
		return
	}
	_, err = m.RunTask(m.ctx, t, "schedule")
	if err != nil {
		log.Printf("scheduled task %d: %v", id, err)
	}
}

// LockKey returns the mutex key for a resource: containers/projects are scoped by kind+target.
func LockKey(kind, target string) string {
	switch {
	case strings.HasPrefix(kind, "compose_"):
		return "project:" + target
	case strings.HasPrefix(kind, "container_"):
		return "container:" + target
	case kind == "cleanup":
		return "cleanup"
	default:
		return kind + ":" + target
	}
}

// TryLock prevents reentry and conflicting operations on the same project/container.
func (m *Manager) TryLock(key string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.locks[key] {
		return false
	}
	m.locks[key] = true
	return true
}

func (m *Manager) Unlock(key string) {
	m.mu.Lock()
	delete(m.locks, key)
	m.mu.Unlock()
}

// RunTask is used by manual "立即执行" and the scheduler with identical validation.
func (m *Manager) RunTask(ctx context.Context, t store.Task, source string) (int64, error) {
	if m.ctx.Err() != nil {
		return 0, m.ctx.Err()
	}
	key := LockKey(t.Kind, t.Target)
	if !m.TryLock(key) {
		return 0, fmt.Errorf("任务或同一资源正在执行中，已拒绝重入")
	}
	r := &store.Run{TaskID: &t.ID, Source: source, Kind: t.Kind, Target: t.Target}
	if err := m.db.StartRun(ctx, r); err != nil {
		m.Unlock(key)
		return 0, err
	}
	ctxRun, cancel := context.WithTimeout(m.ctx, 20*time.Minute)
	m.mu.Lock()
	if m.ctx.Err() != nil {
		m.mu.Unlock()
		cancel()
		m.Unlock(key)
		m.db.FinishRun(context.Background(), r.ID, "canceled", "调度器正在停止", "")
		return 0, m.ctx.Err()
	}
	m.workers.Add(1)
	m.running[r.ID] = cancel
	m.mu.Unlock()
	go func() {
		defer m.workers.Done()
		defer m.Unlock(key)
		defer cancel()
		defer func() {
			m.mu.Lock()
			delete(m.running, r.ID)
			m.mu.Unlock()
		}()
		m.execute(ctxRun, r.ID, t, source)
	}()
	return r.ID, nil
}

func (m *Manager) Cancel(runID int64) error {
	m.mu.Lock()
	cancel := m.running[runID]
	m.mu.Unlock()
	if cancel == nil {
		return fmt.Errorf("执行记录未处于运行中")
	}
	cancel()
	return nil
}

func (m *Manager) execute(ctx context.Context, runID int64, t store.Task, source string) {
	buf := m.db.NewRunLog(runID)
	emit := buf.Emit
	emit(fmt.Sprintf("开始执行：%s / %s（来源：%s）", t.Kind, t.Target, source))
	start := time.Now()
	err := m.exec.Execute(ctx, runID, t.Kind, t.Target, t.Options, emit)
	status, errText := "success", ""
	if ctx.Err() != nil {
		status, errText = "canceled", ctx.Err().Error()
		emit("执行已取消或超时；Docker 实际状态需重新核对")
	} else if err != nil {
		status, errText = "failure", common.Redact(err.Error())
		emit("失败：" + errText)
	} else {
		emit(fmt.Sprintf("执行完成，耗时 %s", time.Since(start).Round(time.Millisecond)))
	}
	buf.Finish(status, errText)
	m.notify.Event(m.ctx, "task", t.Name, status, fmt.Sprintf("任务 %s 对 %s 执行%s", t.Name, t.Target, statusLabel(status)))
	m.db.Audit(context.Background(), "scheduler", "task."+t.Kind, t.Target, status)
}

func statusLabel(s string) string {
	if s == "success" {
		return "成功"
	}
	return "失败"
}

// ---- cron ----

// Parse validates a standard 5-field cron expression. Supports *, */n, ranges, lists and step.
func Parse(expr string) ([5]field, error) {
	var out [5]field
	parts := strings.Fields(expr)
	if len(parts) != 5 {
		return out, fmt.Errorf("Cron 必须是标准五段表达式（分 时 日 月 周）")
	}
	bounds := [5][2]int{{0, 59}, {0, 23}, {1, 31}, {1, 12}, {0, 7}}
	for i, p := range parts {
		f, err := parseField(p, bounds[i][0], bounds[i][1])
		if err != nil {
			return out, fmt.Errorf("第 %d 段无效：%w", i+1, err)
		}
		if i == 4 && f.values[7] {
			f.values[0] = true
			delete(f.values, 7)
		}
		out[i] = f
	}
	return out, nil
}

type field struct {
	values map[int]bool
	any    bool
}

func parseField(s string, min, max int) (field, error) {
	f := field{values: map[int]bool{}}
	if s == "*" {
		f.any = true
		return f, nil
	}
	for _, chunk := range strings.Split(s, ",") {
		step := 1
		base := chunk
		if i := strings.Index(chunk, "/"); i >= 0 {
			base = chunk[:i]
			var err error
			step, err = strconv.Atoi(chunk[i+1:])
			if err != nil || step < 1 {
				return f, fmt.Errorf("步长无效")
			}
		}
		lo, hi := min, max
		if base != "*" {
			if i := strings.Index(base, "-"); i >= 0 {
				var err error
				lo, err = strconv.Atoi(base[:i])
				if err != nil {
					return f, fmt.Errorf("范围无效")
				}
				hi, err = strconv.Atoi(base[i+1:])
				if err != nil {
					return f, fmt.Errorf("范围无效")
				}
			} else {
				var err error
				lo, err = strconv.Atoi(base)
				if err != nil {
					return f, fmt.Errorf("数值无效")
				}
				hi = lo
				if strings.Contains(chunk, "/") {
					hi = max
				}
			}
		}
		if lo < min || hi > max || lo > hi {
			return f, fmt.Errorf("超出范围 %d-%d", min, max)
		}
		for v := lo; v <= hi; {
			f.values[v] = true
			if step > hi-v {
				break
			}
			v += step
		}
	}
	return f, nil
}

func (f field) match(v int, dowSunday int) bool {
	if f.any {
		return true
	}
	if f.values[v] {
		return true
	}
	return v == 7 && f.values[0] && dowSunday == 1
}

// Next returns the next matching time after t in the given IANA zone.
func Next(expr, tz string, after time.Time) (time.Time, bool) {
	fields, err := Parse(expr)
	if err != nil {
		return time.Time{}, false
	}
	loc, err := time.LoadLocation(tz)
	if err != nil {
		return time.Time{}, false
	}
	cur := after.In(loc).Truncate(time.Minute).Add(time.Minute)
	limit := cur.Add(4 * 366 * 24 * time.Hour)
	for cur.Before(limit) {
		dow := int(cur.Weekday())
		dayMatch := fields[2].match(cur.Day(), 0) && fields[4].match(dow, 1)
		if !fields[2].any && !fields[4].any {
			dayMatch = fields[2].match(cur.Day(), 0) || fields[4].match(dow, 1)
		}
		if dayMatch && fields[3].match(int(cur.Month()), 0) &&
			fields[0].match(cur.Minute(), 0) && fields[1].match(cur.Hour(), 0) {
			return cur, true
		}
		cur = cur.Add(time.Minute)
	}
	return time.Time{}, false
}

func Describe(expr string) string {
	f, err := Parse(expr)
	if err != nil {
		return "无效表达式"
	}
	if f[0].any && f[1].any && f[2].any && f[3].any && f[4].any {
		return "每分钟"
	}
	parts := []string{}
	if !f[0].any {
		parts = append(parts, fmt.Sprintf("分钟 %s", joinValues(f[0], 60)))
	}
	if !f[1].any {
		parts = append(parts, fmt.Sprintf("小时 %s", joinValues(f[1], 24)))
	}
	if !f[2].any {
		parts = append(parts, fmt.Sprintf("日 %s", joinValues(f[2], 32)))
	}
	if !f[3].any {
		parts = append(parts, fmt.Sprintf("月 %s", joinValues(f[3], 13)))
	}
	if !f[4].any {
		parts = append(parts, fmt.Sprintf("周 %s", joinValues(f[4], 7)))
	}
	return strings.Join(parts, "，")
}

func joinValues(f field, max int) string {
	keys := []int{}
	for k := range f.values {
		keys = append(keys, k)
	}
	sort.Ints(keys)
	ss := []string{}
	for _, k := range keys {
		ss = append(ss, fmt.Sprint(k))
	}
	return strings.Join(ss, ",")
}
