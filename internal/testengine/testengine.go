// Package testengine 提供内存版 Docker Engine 兼容服务,仅用于自动化测试。
// 它实现 Dockerman 用到的 Engine HTTP API 子集,状态保存在内存里。
package testengine

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"time"
)

type State struct {
	mu         sync.Mutex
	containers map[string]*container
	images     map[string]*image
	volumes    map[string]*volume
	networks   map[string]*network
	seq        int
}

type container struct {
	ID      string            `json:"Id"`
	Names   []string          `json:"Names"`
	Image   string            `json:"Image"`
	ImageID string            `json:"ImageID"`
	Command string            `json:"Command"`
	Created int64             `json:"Created"`
	State   string            `json:"State"`
	Status  string            `json:"Status"`
	Ports   []any             `json:"Ports"`
	Mounts  []any             `json:"Mounts"`
	Labels  map[string]string `json:"Labels"`
	Logs    []string          `json:"-"`
}

type image struct {
	ID         string            `json:"Id"`
	RepoTags   []string          `json:"RepoTags"`
	Created    int64             `json:"Created"`
	Size       int64             `json:"Size"`
	Labels     map[string]string `json:"Labels"`
	Containers int               `json:"Containers"`
}

type volume struct {
	Name       string            `json:"Name"`
	Driver     string            `json:"Driver"`
	Mountpoint string            `json:"Mountpoint"`
	Labels     map[string]string `json:"Labels"`
	Scope      string            `json:"Scope"`
}

type network struct {
	Name       string                        `json:"Name"`
	ID         string                        `json:"Id"`
	Driver     string                        `json:"Driver"`
	Scope      string                        `json:"Scope"`
	Containers map[string]json.RawMessage    `json:"Containers,omitempty"`
	IPAM       map[string][]map[string]string `json:"IPAM,omitempty"`
}

func newState() *State {
	return &State{
		containers: map[string]*container{},
		images:     map[string]*image{},
		volumes:    map[string]*volume{},
		networks:   map[string]*network{},
	}
}

// New 启动一个测试引擎 HTTP 服务,返回其 URL(形如 http://127.0.0.1:12345)。
// 调用方负责 Close。
func New() (*State, *httptest.Server) {
	s := newState()
	srv := httptest.NewServer(http.HandlerFunc(s.ServeHTTP))
	return s, srv
}

// NewState 返回一个未预置数据的引擎状态,可作为 http.Handler 挂到任意地址。
func NewState() *State { return newState() }

func (s *State) nextID(prefix string) string {
	s.seq++
	return fmt.Sprintf("%s%012x", prefix, s.seq)
}

// Seed 预置一批数据,模拟已有环境。
func (s *State) Seed() {
	s.mu.Lock(); defer s.mu.Unlock()
	s.reset()
	s.seedLocked()
}

// reset 清空所有资源。调用方必须已持有锁。
func (s *State) reset() {
	s.containers = map[string]*container{}
	s.images = map[string]*image{}
	s.volumes = map[string]*volume{}
	s.networks = map[string]*network{}
	s.seq = 0
}

// seedLocked 写入预置数据。调用方必须已持有锁。
func (s *State) seedLocked() {
	s.images["sha256:img001"] = &image{ID: "sha256:img001", RepoTags: []string{"mawjgit/heart-rate-share:latest"}, Created: time.Now().Unix(), Size: 42_000_000, Containers: 1}
	s.images["sha256:img002"] = &image{ID: "sha256:img002", RepoTags: []string{"alpine:3.19"}, Created: time.Now().Unix(), Size: 7_000_000}
	s.containers["c001"] = &container{ID: "c001", Names: []string{"/heart-rate-relay"}, Image: "mawjgit/heart-rate-share:latest", ImageID: "sha256:img001", Command: "node server.js", Created: time.Now().Unix(), State: "running", Status: "Up 2 hours", Ports: []any{map[string]any{"IP": "0.0.0.0", "PrivatePort": 8765, "PublicPort": 8765, "Type": "tcp"}, map[string]any{"IP": "0.0.0.0", "PrivatePort": 8765, "PublicPort": 8765, "Type": "udp"}}, Mounts: []any{map[string]any{"Type": "volume", "Name": "app-data", "Source": "/var/lib/docker/volumes/app-data/_data", "Destination": "/app/data"}}, Labels: map[string]string{"com.docker.compose.project": "demo"}, Logs: []string{"服务已启动", "监听 8765 端口"}}
	s.containers["c002"] = &container{ID: "c002", Names: []string{"/old-worker"}, Image: "alpine:3.19", ImageID: "sha256:img002", Command: "sleep 100", Created: time.Now().Unix(), State: "exited", Status: "Exited (0) 5 minutes ago", Ports: []any{}, Labels: map[string]string{"com.docker.compose.project": "demo"}}
	s.volumes["app-data"] = &volume{Name: "app-data", Driver: "local", Mountpoint: "/var/lib/docker/volumes/app-data/_data", Scope: "local"}
	s.networks["net001"] = &network{Name: "bridge", ID: "net001", Driver: "bridge", Scope: "local", Containers: map[string]json.RawMessage{"c001": json.RawMessage("{}")}, IPAM: map[string][]map[string]string{"Config": {{"Subnet": "172.17.0.0/16", "Gateway": "172.17.0.1"}}}}
}

// ServeHTTP 实现 http.Handler,便于 httptest 与独立服务共用。
func (s *State) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// 所有请求的路径都带 /v1.xx 前缀,这里剥掉。
	p := stripVersion(r.URL.Path)
	q := r.URL.Query()
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case p == "/_reseed":
		// 测试专用:清空并重新预置数据,避免多次测试互相污染。
		s.reset()
		s.seedLocked()
		w.WriteHeader(http.StatusOK)
	case p == "/version":
		write(w, map[string]any{"Version": "27.0.0-test", "ApiVersion": "1.44", "Os": "linux", "Arch": "amd64", "KernelVersion": "6.1.0-test"})
	case p == "/_ping":
		w.WriteHeader(http.StatusOK)
	case p == "/system/df":
		write(w, map[string]any{
			"LayersSize": int64(120_000_000),
			"Images": []any{
				map[string]any{"Id": "sha256:img001", "Size": int64(42_000_000), "SharedSize": int64(0)},
				map[string]any{"Id": "sha256:img002", "Size": int64(7_000_000), "SharedSize": int64(0)},
			},
			"Containers": []any{
				map[string]any{"Id": "c001", "SizeRw": int64(2_000_000)},
			},
			"Volumes": []any{
				map[string]any{"Name": "app-data", "UsageData": map[string]any{"Size": int64(5_000_000)}},
			},
			"BuildCache": []any{
				map[string]any{"ID": "cache001", "Type": "regular", "Description": "mount / from exec /bin/sh -c apk add", "Size": int64(12_345_678), "InUse": false, "Shared": false, "UsageCount": 1, "CreatedAt": "2026-11-01T10:00:00Z", "LastUsedAt": "2026-11-02T10:00:00Z"},
				map[string]any{"ID": "cache002", "Type": "source.local", "Description": "local source for context", "Size": int64(4_567_890), "InUse": true, "Shared": true, "UsageCount": 3, "CreatedAt": "2026-11-03T10:00:00Z", "LastUsedAt": "2026-11-09T10:00:00Z"},
			},
		})
	case p == "/info":
		running := 0
		for _, c := range s.containers { if c.State == "running" { running++ } }
		write(w, map[string]any{"Containers": len(s.containers), "ContainersRunning": running, "ContainersPaused": 0, "ContainersStopped": len(s.containers) - running, "Images": len(s.images), "Driver": "overlay2", "OperatingSystem": "测试引擎", "ServerVersion": "27.0.0-test", "MemTotal": int64(8 << 30), "NCPU": 4,
			"RegistryConfig": map[string]any{"IndexConfigs": map[string]any{}, "Mirrors": []string{"https://docker.m.daocloud.io"}}})
	case p == "/containers/create" && r.Method == http.MethodPost:
		var req struct {
			Image string `json:"Image"`
		}
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &req)
		if req.Image == "" { fail(w, 400, "镜像不能为空"); return }
		name := q.Get("name")
		if name == "" { name = "container" + fmt.Sprint(len(s.containers)+1) }
		id := s.nextID("c")
		s.containers[id] = &container{ID: id, Names: []string{"/" + name}, Image: req.Image, ImageID: "sha256:img001",
			Created: time.Now().Unix(), State: "created", Status: "Created", Ports: []any{}, Labels: map[string]string{}}
		write(w, map[string]any{"Id": id})
	case p == "/containers/prune" && r.Method == http.MethodPost:
		n := 0
		for id, c := range s.containers {
			if c.State != "running" { delete(s.containers, id); n++ }
		}
		write(w, map[string]any{"ContainersDeleted": make([]string, n), "SpaceReclaimed": n * 1024})
	case p == "/images/prune" && r.Method == http.MethodPost:
		n := 0
		for id, i := range s.images {
			if i.Containers == 0 { delete(s.images, id); n++ }
		}
		write(w, map[string]any{"ImagesDeleted": make([]any, n), "SpaceReclaimed": n * 1024})
	case p == "/volumes/prune" && r.Method == http.MethodPost:
		n := 0
		for name := range s.volumes { delete(s.volumes, name); n++ }
		write(w, map[string]any{"VolumesDeleted": make([]string, n), "SpaceReclaimed": n * 1024})
	case p == "/networks/prune" && r.Method == http.MethodPost:
		n := 0
		for id, net := range s.networks {
			if len(net.Containers) == 0 { delete(s.networks, id); n++ }
		}
		write(w, map[string]any{"NetworksDeleted": make([]string, n)})
	case p == "/build/prune" && r.Method == http.MethodPost:
		write(w, map[string]any{"CachesDeleted": []string{}, "SpaceReclaimed": 0})
	case strings.HasPrefix(p, "/containers/") && strings.HasSuffix(p, "/stats"):
		id := segment(p, "/containers/", "/stats")
		if _, ok := s.containers[id]; ok {
			write(w, map[string]any{
				"cpu_stats": map[string]any{
					"cpu_usage": map[string]any{"total_usage": uint64(200000000)},
					"system_cpu_usage": uint64(1000000000), "online_cpus": 4,
				},
				"precpu_stats": map[string]any{
					"cpu_usage": map[string]any{"total_usage": uint64(150000000)},
					"system_cpu_usage": uint64(800000000),
				},
				"memory_stats": map[string]any{
					"usage": uint64(64 << 20), "limit": uint64(8 << 30),
					"stats": map[string]any{"cache": uint64(8 << 20)},
				},
			})
		} else { fail(w, 404, "没有这个容器: "+id) }
	case p == "/containers/json":
		all := q.Get("all") == "true"
		out := []container{}
		for _, c := range s.containers { if all || c.State == "running" { out = append(out, *c) } }
		write(w, out)
	case strings.HasPrefix(p, "/containers/") && strings.HasSuffix(p, "/json"):
		id := segment(p, "/containers/", "/json")
		if c, ok := s.containers[id]; ok { write(w, withDetail(c)) } else { fail(w, 404, "没有这个容器: "+id) }
	case strings.HasPrefix(p, "/containers/") && strings.HasSuffix(p, "/logs"):
		id := segment(p, "/containers/", "/logs")
		if c, ok := s.containers[id]; ok { _, _ = io.WriteString(w, strings.Join(c.Logs, "\n")+"\n") } else { fail(w, 404, "没有这个容器: "+id) }
	case strings.HasPrefix(p, "/containers/") && r.Method == http.MethodPost:
		parts := strings.Split(strings.TrimPrefix(p, "/containers/"), "/")
		if len(parts) != 2 { fail(w, 400, "路径无效"); return }
		id, action := parts[0], parts[1]
		c, ok := s.containers[id]
		if !ok { fail(w, 404, "没有这个容器: "+id); return }
		switch action {
		case "start": c.State, c.Status = "running", "Up 1 second"
		case "stop": c.State, c.Status = "exited", "Exited (0) 1 second ago"
		case "restart": c.State, c.Status = "running", "Up 1 second"
		case "pause": c.State, c.Status = "paused", "Up 2 hours (Paused)"
		case "unpause": c.State, c.Status = "running", "Up 2 hours"
		case "kill": c.State, c.Status = "exited", "Exited (137) 1 second ago"
		default: fail(w, 400, "不支持的操作: "+action); return
		}
		c.Logs = append(c.Logs, "容器执行 "+action)
		w.WriteHeader(http.StatusNoContent)
	case strings.HasPrefix(p, "/containers/") && r.Method == http.MethodDelete:
		id := strings.TrimPrefix(p, "/containers/")
		if _, ok := s.containers[id]; !ok { fail(w, 404, "没有这个容器: "+id); return }
		if q.Get("force") != "true" {
			if s.containers[id].State == "running" { fail(w, 409, "容器正在运行,需要强制删除"); return }
		}
		delete(s.containers, id)
		w.WriteHeader(http.StatusNoContent)
	case p == "/images/json":
		out := []image{}
		for _, i := range s.images { out = append(out, *i) }
		write(w, out)
	case strings.HasPrefix(p, "/images/") && strings.HasSuffix(p, "/history"):
		id := segment(p, "/images/", "/history")
		if _, ok := s.images[id]; !ok { fail(w, 404, "没有这个镜像: "+id); return }
		write(w, []map[string]any{
			{"Id": id, "Created": time.Now().Unix() - 3600, "CreatedBy": "ADD file:app /app", "Size": 8_345_678, "Comment": ""},
			{"Id": "<missing>", "Created": time.Now().Unix() - 7200, "CreatedBy": "/bin/sh -c #(nop) CMD [\"/app\"]", "Size": 0, "Comment": ""},
		})
	case strings.HasPrefix(p, "/images/") && strings.HasSuffix(p, "/json"):
		id := segment(p, "/images/", "/json")
		if i, ok := s.images[id]; ok { write(w, i); return }
		// 真实 Docker 允许按引用名(含 tag)inspect;按 RepoTags 匹配
		for _, i := range s.images {
			for _, t := range i.RepoTags {
				if t == id { write(w, i); return }
			}
		}
		fail(w, 404, "没有这个镜像: "+id)
	case p == "/images/create" && r.Method == http.MethodPost:
		ref := q.Get("fromImage")
		if ref == "" { fail(w, 400, "缺少 fromImage"); return }
		w.Header().Set("Content-Type", "application/json")
		for _, step := range []string{"正在拉取清单", "正在下载层", "正在校验", "拉取完成"} {
			_ = json.NewEncoder(w).Encode(map[string]string{"status": step, "id": "layer-" + step, "progress": step + ": " + ref})
			if f, ok := w.(http.Flusher); ok { f.Flush() }
		}
		id := "sha256:" + fmt.Sprintf("%040x", len(s.images)+1)
		s.images[id] = &image{ID: id, RepoTags: []string{ref}, Created: time.Now().Unix(), Size: 12_345_678}
	case strings.HasPrefix(p, "/images/") && strings.HasSuffix(p, "/tag"):
		id := strings.TrimSuffix(strings.TrimPrefix(p, "/images/"), "/tag")
		repo, tag := q.Get("repo"), q.Get("tag")
		if repo == "" { fail(w, 400, "缺少 repo"); return }
		if tag == "" { tag = "latest" }
		i, ok := s.images[id]
		if !ok { fail(w, 404, "没有这个镜像: "+id); return }
		i.RepoTags = append(i.RepoTags, repo+":"+tag)
		w.WriteHeader(http.StatusCreated)
	case strings.HasPrefix(p, "/images/") && r.Method == http.MethodDelete:
		id := strings.TrimPrefix(p, "/images/")
		if _, ok := s.images[id]; ok {
			// 按 ID 删除整个镜像
			delete(s.images, id)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		// 按 repoTag 删除标签引用(镜像层保留)
		for _, img := range s.images {
			保留 := img.RepoTags[:0]
			for _, t := range img.RepoTags {
				if t != id { 保留 = append(保留, t) }
			}
			if len(保留) != len(img.RepoTags) {
				img.RepoTags = 保留
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		fail(w, 404, "没有这个镜像或标签: "+id)
	case p == "/volumes/create" && r.Method == http.MethodPost:
		var req struct{ Name, Driver string }
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &req)
		if req.Name == "" { fail(w, 400, "卷名称不能为空"); return }
		if _, ok := s.volumes[req.Name]; ok { fail(w, 409, "卷已存在"); return }
		s.volumes[req.Name] = &volume{Name: req.Name, Driver: "local", Mountpoint: "/var/lib/docker/volumes/" + req.Name + "/_data", Scope: "local"}
		write(w, s.volumes[req.Name])
	case p == "/networks/create" && r.Method == http.MethodPost:
		var req struct {
			Name string `json:"Name"`
		}
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &req)
		if req.Name == "" { fail(w, 400, "网络名称不能为空"); return }
		id := s.nextID("net")
		s.networks[id] = &network{Name: req.Name, ID: id, Driver: "bridge", Scope: "local"}
		write(w, map[string]any{"Id": id})
	case p == "/volumes":
		out := struct{ Volumes []volume `json:"Volumes"` }{Volumes: []volume{}}
		for _, v := range s.volumes { out.Volumes = append(out.Volumes, *v) }
		write(w, out)
	case strings.HasPrefix(p, "/volumes/") && r.Method == http.MethodDelete:
		name := strings.TrimPrefix(p, "/volumes/")
		if _, ok := s.volumes[name]; !ok { fail(w, 404, "没有这个卷: "+name); return }
		delete(s.volumes, name)
		w.WriteHeader(http.StatusNoContent)
	case p == "/networks":
		out := []network{}
		for _, n := range s.networks { out = append(out, *n) }
		write(w, out)
	case strings.HasPrefix(p, "/networks/") && r.Method == http.MethodDelete:
		id := strings.TrimPrefix(p, "/networks/")
		if _, ok := s.networks[id]; !ok { fail(w, 404, "没有这个网络: "+id); return }
		delete(s.networks, id)
		w.WriteHeader(http.StatusNoContent)
	default:
		fail(w, 404, "测试引擎未实现的接口: "+p)
	}
}

func withDetail(c *container) map[string]any {
	return map[string]any{"Id": c.ID, "Name": strings.TrimPrefix(c.Names[0], "/"), "State": map[string]any{"Status": c.State}, "Config": map[string]any{"Image": c.Image}, "Created": c.Created}
}

func stripVersion(p string) string {
	parts := strings.SplitN(strings.TrimPrefix(p, "/"), "/", 2)
	if len(parts) < 2 || !strings.HasPrefix(parts[0], "v1.") { return p }
	return "/" + parts[1]
}

func segment(p, prefix, suffix string) string {
	return strings.TrimSuffix(strings.TrimPrefix(p, prefix), suffix)
}

func write(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"message": msg})
}
