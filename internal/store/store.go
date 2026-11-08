// Package store 保存 Dockerman 自身的数据(导航条目等)。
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

// NavItem 是导航页的一个应用入口。
type NavItem struct {
	ID        int64     `json:"id"`
	Title     string    `json:"title"`
	URL       string    `json:"url"`
	LanURL    string    `json:"lanUrl"`
	WanURL    string    `json:"wanUrl"`
	Icon      string    `json:"icon"`
	Category  string    `json:"category"`
	Auto      bool      `json:"auto"`
	Container string    `json:"container,omitempty"`
	Port      string    `json:"port,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type file struct {
	NextID    int64             `json:"nextId"`
	Nav       []NavItem         `json:"nav"`
	PortNotes map[string]string `json:"portNotes,omitempty"`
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
		s.data = file{NextID: 1}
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
	if s.data.NextID < 1 {
		s.data.NextID = 1
	}
	return s, nil
}

// Nav 返回手动添加的导航条目(不含自动发现)。
func (s *Store) Nav() []NavItem {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]NavItem, len(s.data.Nav))
	copy(out, s.data.Nav)
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// 按 ID 查找
func (s *Store) NavByID(id int64) (NavItem, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, it := range s.data.Nav {
		if it.ID == id {
			return it, true
		}
	}
	return NavItem{}, false
}

// CreateNav 新增导航条目。
func (s *Store) CreateNav(it NavItem) (NavItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	it.ID = s.data.NextID
	s.data.NextID++
	it.Auto = false
	it.CreatedAt = now
	it.UpdatedAt = now
	s.data.Nav = append(s.data.Nav, it)
	if err := s.save(); err != nil {
		return NavItem{}, err
	}
	return it, nil
}

// UpdateNav 覆盖可编辑字段。
func (s *Store) UpdateNav(id int64, patch NavItem) (NavItem, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Nav {
		if s.data.Nav[i].ID != id {
			continue
		}
		s.data.Nav[i].Title = patch.Title
		s.data.Nav[i].URL = patch.URL
		s.data.Nav[i].LanURL = patch.LanURL
		s.data.Nav[i].WanURL = patch.WanURL
		s.data.Nav[i].Icon = patch.Icon
		s.data.Nav[i].Category = patch.Category
		s.data.Nav[i].UpdatedAt = time.Now()
		if err := s.save(); err != nil {
			return NavItem{}, err
		}
		return s.data.Nav[i], nil
	}
	return NavItem{}, os.ErrNotExist
}

// DeleteNav 删除导航条目。
func (s *Store) DeleteNav(id int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.data.Nav {
		if s.data.Nav[i].ID == id {
			s.data.Nav = append(s.data.Nav[:i], s.data.Nav[i+1:]...)
			return s.save()
		}
	}
	return os.ErrNotExist
}

// PortNotes 返回端口备注(键形如 "tcp:8080")。
func (s *Store) PortNotes() map[string]string {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make(map[string]string, len(s.data.PortNotes))
	for k, v := range s.data.PortNotes {
		out[k] = v
	}
	return out
}

// SetPortNote 写入一条端口备注;值为空表示删除。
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