// Package store 保存 Dockerman 自身的数据。
// 用 JSON 文件而非数据库,保持零第三方依赖;写入走临时文件 + rename 保证原子。
package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// NavOverride 是用户对某个自动发现导航条目的自定义(标题 / 访问地址)。
// 键为容器名。导航条目本身由容器端口实时推导,这里只存覆盖项。
type NavOverride struct {
	Title       string    `json:"title,omitempty"`
	LanURL      string    `json:"lanUrl,omitempty"`
	WanURL      string    `json:"wanUrl,omitempty"`
	Category    string    `json:"category,omitempty"`
	Hidden      bool      `json:"hidden,omitempty"`
	Order       int       `json:"order,omitempty"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// ScheduledTask 是一条定时任务。
// TaskType 对齐原项目的 5 种社区版类型;Kind/Action 为旧字段,仅做兼容。
type ScheduledTask struct {
	ID          int64      `json:"id"`
	Name        string     `json:"name"`
	TaskType    string     `json:"taskType"` // container_start|container_stop|container_restart|image_update_check|build_cache_prune
	Kind        string     `json:"kind"`     // 兼容:container | compose
	Target      string     `json:"target"`   // 容器名(可逗号分隔多个)或编排项目名
	Action      string     `json:"action"`   // 兼容:start | stop | restart
	Payload     string     `json:"payload"`  // build_cache_prune 的 JSON 参数
	Schedule    string     `json:"schedule"` // 5 段 cron
	Enabled     bool       `json:"enabled"`
	LastRun     *time.Time `json:"lastRun,omitempty"`
	LastStatus  string     `json:"lastStatus,omitempty"`
	LastError   string     `json:"lastError,omitempty"`
	NextRun     *time.Time `json:"nextRun,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// TaskRun 是一次执行记录(执行历史)。
type TaskRun struct {
	ID         int64     `json:"id"`
	TaskID     int64     `json:"taskId"`
	Status     string    `json:"status"` // 成功 | 失败
	Message    string    `json:"message"`
	Manual     bool      `json:"manual"`
	StartedAt  time.Time `json:"startedAt"`
	FinishedAt time.Time `json:"finishedAt"`
}

// Notification 是一条系统通知。
type Notification struct {
	ID        int64     `json:"id"`
	Type      string    `json:"type"`    // info | success | warning | error
	Category  string    `json:"category"` // system | task | image | deploy
	Title     string    `json:"title"`
	Message   string    `json:"message"`
	Read      bool      `json:"read"`
	CreatedAt time.Time `json:"createdAt"`
}

// NotificationChannel 是一条通知渠道配置。
type NotificationChannel struct {
	ID        string            `json:"id"`
	Name      string            `json:"name"`
	Type      string            `json:"type"` // webhook|wecom|ntfy|gotify|bark|pushplus
	Config    map[string]string `json:"config"`
	Enabled   bool              `json:"enabled"`
	CreatedAt time.Time         `json:"createdAt"`
}

// ComposeRemark 是编排项目的备注。
type ComposeRemark struct {
	Remark    string    `json:"remark"`
	GitURL    string    `json:"gitUrl,omitempty"`
	GitBranch string    `json:"gitBranch,omitempty"`
	GitSubdir string    `json:"gitSubdir,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// ComposeSnapshot 是一次配置历史快照。
type ComposeSnapshot struct {
	ID        int64     `json:"id"`
	Project   string    `json:"project"`
	Content   string    `json:"content"`
	Hash      string    `json:"hash"`
	CreatedAt time.Time `json:"createdAt"`
}

type file struct {
	NextTaskID     int64                    `json:"nextTaskId"`
	NextSnapID     int64                    `json:"nextSnapshotId"`
	NextRunID      int64                    `json:"nextRunId"`
	NavOverrides   map[string]NavOverride   `json:"navOverrides,omitempty"`
	PortNotes      map[string]string        `json:"portNotes,omitempty"`
	Tasks          []ScheduledTask          `json:"tasks,omitempty"`
	TaskRuns       []TaskRun                `json:"taskRuns,omitempty"`
	Remarks        map[string]ComposeRemark `json:"composeRemarks,omitempty"`
	Snapshots      []ComposeSnapshot        `json:"composeSnapshots,omitempty"`
	ImageUpdates   map[string]bool          `json:"imageUpdates,omitempty"`
	ImageCheckAt   time.Time                `json:"imageCheckAt,omitempty"`
	KV             map[string]string        `json:"kv,omitempty"`
	Channels       []NotificationChannel    `json:"channels,omitempty"`
	Notifications  []Notification           `json:"notifications,omitempty"`
	NextNotifID    int64                    `json:"nextNotifId,omitempty"`
	Metrics        []MetricPoint            `json:"metrics,omitempty"`
}

// MetricPoint 是一次资源采样(进程可见的 CPU/内存)。
type MetricPoint struct {
	At       time.Time `json:"at"`
	CPUPct   float64   `json:"cpuPct"`
	MemBytes uint64    `json:"memBytes"`
	MemLimit uint64    `json:"memLimit"`
}

// Store 绑定一个数据目录。
type Store struct {
	mu   sync.Mutex
	path string
	data file
}

// Open 打开(必要时创建)数据目录。
func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "dockerman.json")}
	b, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) {
		s.data = file{NextTaskID: 1, NextSnapID: 1, NextRunID: 1}
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	if len(b) > 0 {
		if err := json.Unmarshal(b, &s.data); err != nil {
			return nil, err
		}
	}
	if s.data.NextTaskID < 1 {
		s.data.NextTaskID = 1
	}
	if s.data.NextSnapID < 1 {
		s.data.NextSnapID = 1
	}
	if s.data.NextRunID < 1 {
		s.data.NextRunID = 1
	}
	return s, nil
}

// ---------- 导航覆盖项 ----------

func (s *Store) NavOverrides() map[string]NavOverride {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]NavOverride, len(s.data.NavOverrides))
	for k, v := range s.data.NavOverrides {
		out[k] = v
	}
	return out
}

func (s *Store) SetNavOverride(key string, ov NavOverride) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.NavOverrides == nil {
		s.data.NavOverrides = map[string]NavOverride{}
	}
	ov.UpdatedAt = time.Now()
	s.data.NavOverrides[key] = ov
	return s.save()
}

func (s *Store) DeleteNavOverride(key string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.data.NavOverrides, key)
	return s.save()
}

// DeleteNavOverrides 批量删除覆盖项(返回实际删除数)。
func (s *Store) DeleteNavOverrides(keys []string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, k := range keys {
		if _, ok := s.data.NavOverrides[k]; ok {
			delete(s.data.NavOverrides, k)
			n++
		}
	}
	if n == 0 { return 0, nil }
	return n, s.save()
}

// ---------- 端口备注 ----------

func (s *Store) PortNotes() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]string, len(s.data.PortNotes))
	for k, v := range s.data.PortNotes {
		out[k] = v
	}
	return out
}

func (s *Store) SetPortNote(key, note string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.PortNotes == nil {
		s.data.PortNotes = map[string]string{}
	}
	if note = strings.TrimSpace(note); note == "" {
		delete(s.data.PortNotes, key)
	} else {
		s.data.PortNotes[key] = note
	}
	return s.save()
}

// ---------- 定时任务 ----------

func (s *Store) Tasks() []ScheduledTask {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]ScheduledTask, len(s.data.Tasks))
	copy(out, s.data.Tasks)
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

func (s *Store) TaskByID(id int64) (ScheduledTask, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, t := range s.data.Tasks {
		if t.ID == id {
			return t, true
		}
	}
	return ScheduledTask{}, false
}

func (s *Store) CreateTask(t ScheduledTask) (ScheduledTask, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	t.ID = s.data.NextTaskID
	s.data.NextTaskID++
	t.CreatedAt = time.Now()
	s.data.Tasks = append(s.data.Tasks, t)
	return t, s.save()
}

func (s *Store) UpdateTask(t ScheduledTask) (ScheduledTask, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Tasks {
		if s.data.Tasks[i].ID != t.ID {
			continue
		}
		// 保留运行时字段
		t.CreatedAt = s.data.Tasks[i].CreatedAt
		t.LastRun = s.data.Tasks[i].LastRun
		t.LastStatus = s.data.Tasks[i].LastStatus
		t.LastError = s.data.Tasks[i].LastError
		s.data.Tasks[i] = t
		return t, s.save()
	}
	return ScheduledTask{}, os.ErrNotExist
}

func (s *Store) DeleteTask(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Tasks {
		if s.data.Tasks[i].ID == id {
			s.data.Tasks = append(s.data.Tasks[:i], s.data.Tasks[i+1:]...)
			return s.save()
		}
	}
	return os.ErrNotExist
}

// SetTaskNext 只更新下次执行时间,不影响上次执行记录。
func (s *Store) SetTaskNext(id int64, next *time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Tasks {
		if s.data.Tasks[i].ID != id {
			continue
		}
		s.data.Tasks[i].NextRun = next
		return s.save()
	}
	return os.ErrNotExist
}

// RecordTaskRun 记录一次执行结果,同时写入执行历史。
func (s *Store) RecordTaskRun(id int64, at time.Time, status, errMsg string, next *time.Time, manual bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Tasks {
		if s.data.Tasks[i].ID != id {
			continue
		}
		t := at
		s.data.Tasks[i].LastRun = &t
		s.data.Tasks[i].LastStatus = status
		s.data.Tasks[i].LastError = errMsg
		s.data.Tasks[i].NextRun = next
		break
	}
	s.data.TaskRuns = append(s.data.TaskRuns, TaskRun{
		ID: s.data.NextRunID, TaskID: id, Status: status, Message: errMsg,
		Manual: manual, StartedAt: at, FinishedAt: time.Now(),
	})
	s.data.NextRunID++
	// 每任务保留最近 50 条历史
	var 保留 []TaskRun
	计数 := map[int64]int{}
	for i := len(s.data.TaskRuns) - 1; i >= 0; i-- {
		r := s.data.TaskRuns[i]
		if 计数[r.TaskID] < 50 {
			保留 = append(保留, r)
			计数[r.TaskID]++
		}
	}
	for i, j := 0, len(保留)-1; i < j; i, j = i+1, j-1 {
		保留[i], 保留[j] = 保留[j], 保留[i]
	}
	s.data.TaskRuns = 保留
	return s.save()
}

// TaskRuns 返回某任务的执行历史,最新在前。
func (s *Store) TaskRuns(taskID int64) []TaskRun {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []TaskRun{}
	for _, r := range s.data.TaskRuns {
		if r.TaskID == taskID {
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out
}

// ---------- 编排备注与历史 ----------

func (s *Store) Remarks() map[string]ComposeRemark {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]ComposeRemark, len(s.data.Remarks))
	for k, v := range s.data.Remarks {
		out[k] = v
	}
	return out
}

func (s *Store) SetRemark(project, remark string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.Remarks == nil {
		s.data.Remarks = map[string]ComposeRemark{}
	}
	旧 := s.data.Remarks[project]
	旧.Remark = strings.TrimSpace(remark)
	旧.UpdatedAt = time.Now()
	s.data.Remarks[project] = 旧
	return s.save()
}

// SetGitSource 记录项目的 Git 来源,保留已有备注。
func (s *Store) SetGitSource(project, url, branch, subdir string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.Remarks == nil {
		s.data.Remarks = map[string]ComposeRemark{}
	}
	旧 := s.data.Remarks[project]
	旧.GitURL, 旧.GitBranch, 旧.GitSubdir = url, branch, subdir
	旧.UpdatedAt = time.Now()
	s.data.Remarks[project] = 旧
	return s.save()
}

// GitSource 返回项目的 Git 来源。
func (s *Store) GitSource(project string) (ComposeRemark, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r, ok := s.data.Remarks[project]
	return r, ok && r.GitURL != ""
}

// AddSnapshot 保存一份配置快照;内容未变时不重复保存。
func (s *Store) AddSnapshot(project, content, hash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, snap := range s.data.Snapshots {
		if snap.Project == project && snap.Hash == hash {
			return nil
		}
	}
	s.data.Snapshots = append(s.data.Snapshots, ComposeSnapshot{
		ID: s.data.NextSnapID, Project: project, Content: content, Hash: hash, CreatedAt: time.Now(),
	})
	s.data.NextSnapID++
	// 每个项目只保留最近 20 份
	var 保留 []ComposeSnapshot
	计数 := map[string]int{}
	for i := len(s.data.Snapshots) - 1; i >= 0; i-- {
		p := s.data.Snapshots[i].Project
		if 计数[p] < 20 {
			保留 = append(保留, s.data.Snapshots[i])
			计数[p]++
		}
	}
	for i, j := 0, len(保留)-1; i < j; i, j = i+1, j-1 {
		保留[i], 保留[j] = 保留[j], 保留[i]
	}
	s.data.Snapshots = 保留
	return s.save()
}

// Snapshots 返回某项目的历史,最新在前。
func (s *Store) Snapshots(project string) []ComposeSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []ComposeSnapshot{}
	for _, snap := range s.data.Snapshots {
		if snap.Project == project {
			out = append(out, snap)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID > out[j].ID })
	return out
}

func (s *Store) SnapshotByID(id int64) (ComposeSnapshot, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, snap := range s.data.Snapshots {
		if snap.ID == id {
			return snap, true
		}
	}
	return ComposeSnapshot{}, false
}

// AddNotification 追加一条通知,保留最近 200 条。
func (s *Store) AddNotification(n Notification) (Notification, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.NextNotifID < 1 { s.data.NextNotifID = 1 }
	n.ID = s.data.NextNotifID
	s.data.NextNotifID++
	n.CreatedAt = time.Now()
	s.data.Notifications = append(s.data.Notifications, n)
	if len(s.data.Notifications) > 200 {
		s.data.Notifications = s.data.Notifications[len(s.data.Notifications)-200:]
	}
	return n, s.save()
}

func (s *Store) Notifications(limit int) []Notification {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Notification, len(s.data.Notifications))
	copy(out, s.data.Notifications)
	// 最新在前
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 { out[i], out[j] = out[j], out[i] }
	if limit > 0 && len(out) > limit { out = out[:limit] }
	return out
}

func (s *Store) NotificationSummary() (total, unread int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	total = len(s.data.Notifications)
	for _, n := range s.data.Notifications { if !n.Read { unread++ } }
	return
}

func (s *Store) MarkNotificationRead(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Notifications {
		if s.data.Notifications[i].ID == id { s.data.Notifications[i].Read = true; return s.save() }
	}
	return errors.New("通知不存在")
}

func (s *Store) MarkAllNotificationsRead() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Notifications { s.data.Notifications[i].Read = true }
	return s.save()
}

func (s *Store) DeleteNotification(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Notifications {
		if s.data.Notifications[i].ID == id {
			s.data.Notifications = append(s.data.Notifications[:i], s.data.Notifications[i+1:]...)
			return s.save()
		}
	}
	return errors.New("通知不存在")
}

func (s *Store) ClearNotifications() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.Notifications = nil
	return s.save()
}

// AddMetric 保存一次采样,按分钟去重,最多保留 30 天(43200 条)。
func (s *Store) AddMetric(p MetricPoint) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	分钟 := p.At.Truncate(time.Minute)
	if n := len(s.data.Metrics); n > 0 && s.data.Metrics[n-1].At.Truncate(time.Minute).Equal(分钟) {
		// 同一分钟保留较高值,避免重复拉低峰值
		旧 := &s.data.Metrics[n-1]
		if p.CPUPct > 旧.CPUPct { 旧.CPUPct = p.CPUPct }
		if p.MemBytes > 旧.MemBytes { 旧.MemBytes = p.MemBytes }
	} else {
		p.At = 分钟
		s.data.Metrics = append(s.data.Metrics, p)
	}
	if len(s.data.Metrics) > 10080 {
		s.data.Metrics = s.data.Metrics[len(s.data.Metrics)-10080:]
	}
	return s.save()
}

// LatestMetric 返回最近一次采样点。
func (s *Store) LatestMetric() (MetricPoint, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.data.Metrics) == 0 { return MetricPoint{}, false }
	return s.data.Metrics[len(s.data.Metrics)-1], true
}

// MetricsSince 返回 from 之后的采样点。
func (s *Store) MetricsSince(from time.Time) []MetricPoint {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []MetricPoint{}
	for _, m := range s.data.Metrics {
		if !m.At.Before(from) { out = append(out, m) }
	}
	return out
}

// Channels 返回所有通知渠道。
func (s *Store) Channels() []NotificationChannel {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]NotificationChannel, len(s.data.Channels))
	copy(out, s.data.Channels)
	return out
}

func (s *Store) ChannelByID(id string) (NotificationChannel, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.data.Channels {
		if c.ID == id { return c, true }
	}
	return NotificationChannel{}, false
}

func (s *Store) CreateChannel(c NotificationChannel) (NotificationChannel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c.ID = "ch-" + strconv.FormatInt(time.Now().UnixNano(), 36)
	c.CreatedAt = time.Now()
	s.data.Channels = append(s.data.Channels, c)
	return c, s.save()
}

func (s *Store) UpdateChannel(c NotificationChannel) (NotificationChannel, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Channels {
		if s.data.Channels[i].ID != c.ID { continue }
		c.CreatedAt = s.data.Channels[i].CreatedAt
		s.data.Channels[i] = c
		return c, s.save()
	}
	return NotificationChannel{}, errors.New("渠道不存在")
}

func (s *Store) DeleteChannel(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Channels {
		if s.data.Channels[i].ID == id {
			s.data.Channels = append(s.data.Channels[:i], s.data.Channels[i+1:]...)
			return s.save()
		}
	}
	return errors.New("渠道不存在")
}

// GetKV 读取一个 UI 偏好。
func (s *Store) GetKV(key string) (string, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	v, ok := s.data.KV[key]
	return v, ok
}

func (s *Store) SetKV(key, value string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.KV == nil {
		s.data.KV = map[string]string{}
	}
	s.data.KV[key] = value
	return s.save()
}

func (s *Store) AllKV() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]string, len(s.data.KV))
	for k, v := range s.data.KV {
		out[k] = v
	}
	return out
}

// SaveImageUpdates 保存一轮镜像检测结果。
func (s *Store) SaveImageUpdates(updates map[string]bool, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.data.ImageUpdates = updates
	s.data.ImageCheckAt = at
	return s.save()
}

func (s *Store) ImageUpdates() (map[string]bool, time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]bool, len(s.data.ImageUpdates))
	for k, v := range s.data.ImageUpdates {
		out[k] = v
	}
	return out, s.data.ImageCheckAt
}

// SetImageUpdate 更新单个 tag 的检测状态(拉取后置为 false)。
func (s *Store) SetImageUpdate(tag string, has bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.data.ImageUpdates == nil {
		s.data.ImageUpdates = map[string]bool{}
	}
	s.data.ImageUpdates[tag] = has
	return s.save()
}

// save 需在持锁状态下调用。
func (s *Store) save() error {
	b, err := json.MarshalIndent(s.data, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, s.path)
}