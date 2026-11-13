package ops

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/store"
)

type Status string

const (
	Running  Status = "running"
	Success  Status = "success"
	Failure  Status = "failure"
	Canceled Status = "canceled"
)

type Task struct {
	ID       int64  `json:"id"`
	Kind     string `json:"kind"`
	Target   string `json:"target"`
	Status   Status `json:"status"`
	Started  int64  `json:"started"`
	Finished *int64 `json:"finished"`
	Error    string `json:"error"`
	Log      string `json:"log"`
	cancel   context.CancelFunc
}

type Fn func(ctx context.Context, emit func(string)) error

type Manager struct {
	db      *store.DB
	mu      sync.RWMutex
	tasks   map[int64]*Task
	runners int
	closed  bool
	workers sync.WaitGroup
}

func New(db *store.DB) *Manager {
	return &Manager{db: db, tasks: map[int64]*Task{}}
}

const maxActive = 8

// Start returns a task id immediately; the client polls status and logs.
func (m *Manager) Start(parent context.Context, kind, target string, fn Fn) (int64, error) {
	m.mu.Lock()
	if m.closed || m.runners >= maxActive {
		m.mu.Unlock()
		return 0, errors.New("服务正在停止或并发长任务过多")
	}
	r := &store.Run{Source: "manual", Kind: kind, Target: target}
	if err := m.db.StartRun(parent, r); err != nil {
		m.mu.Unlock()
		return 0, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	t := &Task{ID: r.ID, Kind: kind, Target: target, Status: Running, Started: r.Started, cancel: cancel}
	m.tasks[r.ID] = t
	m.runners++
	m.workers.Add(1)
	m.mu.Unlock()
	go m.run(ctx, t, fn)
	return r.ID, nil
}

func (m *Manager) Stop() {
	m.mu.Lock()
	m.closed = true
	for _, task := range m.tasks {
		if task.Status == Running {
			task.cancel()
		}
	}
	m.mu.Unlock()
	m.workers.Wait()
}

func (m *Manager) run(ctx context.Context, t *Task, fn Fn) {
	defer m.workers.Done()
	defer func() {
		m.mu.Lock()
		m.runners--
		m.mu.Unlock()
		m.PruneInMemory()
	}()
	defer t.cancel()
	buf := &common.BoundedLog{}
	var emitMu sync.Mutex
	emit := func(s string) {
		emitMu.Lock()
		defer emitMu.Unlock()
		line := common.Redact(s) + "\n"
		_, _ = buf.Write([]byte(line))
		m.mu.Lock()
		t.Log = buf.String()
		m.mu.Unlock()
		m.db.AppendRunLog(context.Background(), t.ID, buf.String())
	}
	status, errText := Success, ""
	err := fn(ctx, emit)
	if err == nil && ctx.Err() != nil {
		err = ctx.Err()
	}
	if err != nil {
		status = Failure
		errText = common.Redact(err.Error())
		emit("失败：" + errText)
		if ctx.Err() != nil {
			status = Canceled
			emit("注意：超时或取消后不会假设 Docker 已回滚，请查看项目实际状态")
		}
	} else {
		emit("命令执行完成")
	}
	now := time.Now().Unix()
	m.mu.Lock()
	t.Status, t.Error, t.Finished = status, errText, &now
	t.Log = buf.String()
	m.mu.Unlock()
	m.db.FinishRun(context.Background(), t.ID, string(status), errText, buf.String())
}

func (m *Manager) Get(id int64) (*Task, bool) {
	m.mu.RLock()
	t, ok := m.tasks[id]
	if ok {
		cp := *t
		cp.cancel = nil
		m.mu.RUnlock()
		return &cp, true
	}
	m.mu.RUnlock()
	r, err := m.db.Run(context.Background(), id)
	if err != nil {
		return nil, false
	}
	return fromRun(r), true
}

func fromRun(r store.Run) *Task {
	t := &Task{ID: r.ID, Kind: r.Kind, Target: r.Target, Status: Status(r.Status), Started: r.Started, Finished: r.Finished, Error: r.Error, Log: r.Log}
	return t
}

func (m *Manager) List() []*Task {
	// 近期历史记录 + 活跃任务，合并展示
	runs, err := m.db.Runs(context.Background(), 0, 30)
	if err != nil {
		return nil
	}
	seen := map[int64]bool{}
	out := []*Task{}
	m.mu.RLock()
	ids := []int64{}
	for id := range m.tasks {
		ids = append(ids, id)
	}
	m.mu.RUnlock()
	sort.Slice(ids, func(i, j int) bool { return ids[i] > ids[j] })
	for _, id := range ids {
		if t, ok := m.Get(id); ok {
			out = append(out, t)
			seen[id] = true
		}
	}
	for _, r := range runs {
		if !seen[r.ID] {
			out = append(out, fromRun(r))
		}
	}
	return out
}

func (m *Manager) Cancel(id int64) error {
	m.mu.RLock()
	t, ok := m.tasks[id]
	var cancel context.CancelFunc
	if ok && t.Status == Running {
		cancel = t.cancel
	}
	m.mu.RUnlock()
	if cancel == nil {
		return fmt.Errorf("任务不处于运行中")
	}
	cancel()
	return nil
}

// PruneInMemory drops finished task objects after a bound; history stays in SQLite.
func (m *Manager) PruneInMemory() {
	m.mu.Lock()
	defer m.mu.Unlock()
	if len(m.tasks) <= 100 {
		return
	}
	ids := []int64{}
	for id, t := range m.tasks {
		if t.Finished != nil {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	for _, id := range ids {
		if len(m.tasks) <= 100 {
			break
		}
		delete(m.tasks, id)
	}
}
