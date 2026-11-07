// Package store 保存应用自身的数据(Dockerman 编排项目)。
// Docker 资源一律以引擎为准,不在这里缓存。
package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"
	"time"
)

type Project struct {
	Name      string    `json:"name"`
	Compose   string    `json:"compose"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Store struct {
	path string
	mu   sync.Mutex
	projects map[string]*Project
}

func Open(dir string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil { return nil, err }
	s := &Store{path: filepath.Join(dir, "projects.json"), projects: map[string]*Project{}}
	b, err := os.ReadFile(s.path)
	if errors.Is(err, os.ErrNotExist) { return s, nil }
	if err != nil { return nil, err }
	if len(b) > 0 {
		if err := json.Unmarshal(b, &s.projects); err != nil { return nil, err }
	}
	return s, nil
}

func (s *Store) List() []Project {
	s.mu.Lock(); defer s.mu.Unlock()
	out := make([]Project, 0, len(s.projects))
	for _, p := range s.projects { out = append(out, *p) }
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func (s *Store) Get(name string) (Project, bool) {
	s.mu.Lock(); defer s.mu.Unlock()
	p, ok := s.projects[name]
	if !ok { return Project{}, false }
	return *p, true
}

func (s *Store) Put(p Project) error {
	s.mu.Lock(); defer s.mu.Unlock()
	now := time.Now()
	if p.CreatedAt.IsZero() { p.CreatedAt = now }
	p.UpdatedAt = now
	s.projects[p.Name] = &p
	return s.save()
}

func (s *Store) SetStatus(name, status string) error {
	s.mu.Lock(); defer s.mu.Unlock()
	p, ok := s.projects[name]
	if !ok { return errors.New("项目不存在") }
	p.Status = status
	p.UpdatedAt = time.Now()
	return s.save()
}

func (s *Store) Delete(name string) error {
	s.mu.Lock(); defer s.mu.Unlock()
	if _, ok := s.projects[name]; !ok { return errors.New("项目不存在") }
	delete(s.projects, name)
	return s.save()
}

// save 必须先持有锁。用临时文件 + rename 保证写入原子。
func (s *Store) save() error {
	b, err := json.MarshalIndent(s.projects, "", "  ")
	if err != nil { return err }
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil { return err }
	return os.Rename(tmp, s.path)
}
