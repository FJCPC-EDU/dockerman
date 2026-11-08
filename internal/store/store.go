// Package store 保存 Dockerman 自身的数据。
// 用 JSON 文件而非数据库,保持零第三方依赖;写入走临时文件 + rename 保证原子。
package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// NavOverride 是用户对某个自动发现导航条目的自定义(标题 / 访问地址)。
// 键为容器名。导航条目本身由容器端口实时推导,这里只存覆盖项。
type NavOverride struct {
	Title     string    `json:"title,omitempty"`
	LanURL    string    `json:"lanUrl,omitempty"`
	WanURL    string    `json:"wanUrl,omitempty"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// ScheduledTask 是一条定时任务。
type ScheduledTask struct {
	ID         int64      `json:"id"`
	Name       string     `json:"name"`
	Kind       string     `json:"kind"`     // container | compose
	Target     string     `json:"target"`   // 容器名或编排项目名
	Action     string     `json:"action"`   // start | stop | restart
	Schedule   string     `json:"schedule"` // 5 段 cron
	Enabled    bool       `json:"enabled"`
	LastRun    *time.Time `json:"lastRun,omitempty"`
	LastStatus string     `json:"lastStatus,omitempty"`
	LastError  string     `json:"lastError,omitempty"`
	NextRun    *time.Time `json:"nextRun,omitempty"`
	CreatedAt  time.Time  `json:"createdAt"`
}

// ComposeRemark 是编排项目的备注。
type ComposeRemark struct {
	Remark    string    `json:"remark"`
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
	NextTaskID    int64                      `json:"nextTaskId"`
	NextSnapID    int64                      `json:"nextSnapshotId"`
	NavOverrides  map[string]NavOverride     `json:"navOverrides,omitempty"`
	PortNotes     map[string]string          `json:"portNotes,omitempty"`
	Tasks         []ScheduledTask            `json:"tasks,omitempty"`
	Remarks       map[string]ComposeRemark   `json:"composeRemarks,omitempty"`
	Snapshots     []ComposeSnapshot          `json:"composeSnapshots,omitempty"`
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
		s.data = file{NextTaskID: 1, NextSnapID: 1}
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

// RecordTaskRun 记录一次执行结果。
func (s *Store) RecordTaskRun(id int64, at time.Time, status, errMsg string, next *time.Time) error {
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
		return s.save()
	}
	return os.ErrNotExist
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
	s.data.Remarks[project] = ComposeRemark{Remark: strings.TrimSpace(remark), UpdatedAt: time.Now()}
	return s.save()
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