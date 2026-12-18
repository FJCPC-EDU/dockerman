package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/compose"
	"dockerman/internal/docker"
	"github.com/distribution/reference"
)

type projectImageRefs struct {
	Refs  []string
	Error string
}

func canonicalImageRef(value string) string {
	named, err := reference.ParseDockerRef(strings.TrimSpace(value))
	if err != nil {
		return strings.TrimSpace(value)
	}
	domain := strings.ToLower(reference.Domain(named))
	if domain == "registry-1.docker.io" {
		domain = "docker.io"
	}
	path := reference.Path(named)
	if domain == "docker.io" && !strings.Contains(path, "/") {
		path = "library/" + path
	}
	name := domain + "/" + path
	if digest, ok := named.(reference.Digested); ok {
		return name + "@" + digest.Digest().String()
	}
	return name + ":" + named.(reference.Tagged).Tag()
}

func projectImages(ctx context.Context, files compose.Files, abs string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	// --images also emits generated names for build-only services. Only use
	// explicit service images. Never expose the resolved config in logs/errors.
	args, err := composeArgs(abs, files.Selected, files.Project, files.Profile, "config", "--format", "json")
	if err != nil {
		return nil, err
	}
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Dir = abs
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	refs, parseErr := serviceImageRefs(io.LimitReader(stdout, 16<<20))
	if parseErr != nil {
		cancel()
	}
	waitErr := cmd.Wait()
	if parseErr != nil {
		return nil, parseErr
	}
	if waitErr != nil {
		return nil, fmt.Errorf("解析 Compose 镜像失败：%w", waitErr)
	}
	return refs, nil
}

func serviceImageRefs(input io.Reader) ([]string, error) {
	var config struct {
		Services map[string]struct{ Image string }
	}
	dec := json.NewDecoder(input)
	if dec.Decode(&config) != nil || len(config.Services) == 0 || dec.Decode(new(any)) != io.EOF {
		return nil, fmt.Errorf("无法读取 Compose 服务配置，请检查文件及配置大小（上限 16 MiB）")
	}
	set := map[string]bool{}
	for _, service := range config.Services {
		if ref := strings.TrimSpace(service.Image); ref != "" {
			set[canonicalImageRef(ref)] = true
		}
	}
	refs := make([]string, 0, len(set))
	for ref := range set {
		refs = append(refs, ref)
	}
	sort.Strings(refs)
	return refs, nil
}

func (s *Server) invalidateProjectImages(dir string) {
	s.projectRefsMu.Lock()
	delete(s.projectRefs, dir)
	s.projectRefsVersion++
	s.projectRefsMu.Unlock()
}

// A deployment can finish before the first scheduled scan, or while scans are disabled.
func (s *Server) cacheProjectRefresh(version uint64, dir string, refs []string) {
	s.projectRefsMu.Lock()
	defer s.projectRefsMu.Unlock()
	if version != s.projectRefsVersion {
		return
	}
	if s.projectRefs == nil {
		s.projectRefs = make(map[string]projectImageRefs)
	}
	s.projectRefs[dir] = projectImageRefs{Refs: refs}
}

func (s *Server) cacheProjectImages(version uint64, resolved map[string]projectImageRefs) {
	s.projectRefsMu.Lock()
	defer s.projectRefsMu.Unlock()
	// A file/selection change during CLI execution must not resurrect the previous association.
	if version == s.projectRefsVersion {
		s.projectRefs = resolved
	}
}

// Resolve the selected Compose files with Compose itself, including .env, profiles and overrides.
func (s *Server) scanImageRefs(ctx context.Context) ([]string, error) {
	s.projectRefsMu.RLock()
	version := s.projectRefsVersion
	s.projectRefsMu.RUnlock()
	projects, err := s.compose.Scan(ctx, nil)
	if err != nil {
		return nil, err
	}
	resolved := make(map[string]projectImageRefs, len(projects))
	var mu sync.Mutex
	var wg sync.WaitGroup
	workers := make(chan struct{}, 4)
	for _, project := range projects {
		select {
		case workers <- struct{}{}:
		case <-ctx.Done():
			wg.Wait()
			return nil, ctx.Err()
		}
		wg.Add(1)
		go func(dir string) {
			defer wg.Done()
			defer func() { <-workers }()
			files, abs, err := s.compose.Selection(ctx, dir)
			result := projectImageRefs{Refs: []string{}}
			if err == nil {
				result.Refs, err = projectImages(ctx, files, abs)
			}
			if err != nil {
				result.Error = common.Redact(err.Error())
			}
			mu.Lock()
			resolved[dir] = result
			mu.Unlock()
		}(project.Dir)
	}
	wg.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	s.cacheProjectImages(version, resolved)
	set := map[string]bool{}
	for _, project := range resolved {
		for _, ref := range project.Refs {
			set[ref] = true
		}
	}
	refs := make([]string, 0, len(set))
	for ref := range set {
		refs = append(refs, ref)
	}
	sort.Strings(refs)
	return refs, nil
}

func (s *Server) handleImageUpdates(w http.ResponseWriter, r *http.Request) {
	state := s.updates.State()
	// Project configuration may retain references to images that have never been pulled, but
	// the Images page only presents results backed by a tag in the current Docker inventory.
	images, err := s.docker.ListImages(r.Context())
	if err != nil {
		fail(w, http.StatusBadGateway, "读取本地镜像清单失败："+common.Redact(err.Error()))
		return
	}
	state.Results = projectLocalImageResults(state.Results, images)
	writeJSON(w, http.StatusOK, state)
}

func projectLocalImageResults(results []docker.ImageUpdateResult, images []docker.ImageRow) []docker.ImageUpdateResult {
	live := make(map[string]string)
	for _, image := range images {
		if image.Dangling {
			live[image.ID] = image.ID
		}
		for _, tag := range image.RepoTags {
			if tag != "" && tag != "<none>:<none>" {
				live[canonicalImageRef(tag)] = image.ID
			}
		}
	}
	// Cached refs that no current local tag carries are history, never current page data.
	kept := make([]docker.ImageUpdateResult, 0, len(results))
	for _, result := range results {
		if result.Tracked != nil && !*result.Tracked {
			continue
		}
		key := canonicalImageRef(result.Ref)
		if strings.HasPrefix(result.Ref, "sha256:") {
			key = result.Ref
		}
		if id, ok := live[key]; !ok || id != result.ImageID {
			continue
		}
		kept = append(kept, result)
	}
	return kept
}

func (s *Server) handleImageScan(w http.ResponseWriter, r *http.Request) {
	if s.updates.State().Scanning {
		fail(w, http.StatusConflict, "镜像更新检查正在执行")
		return
	}
	id, err := s.startOp(r.Context(), "image_scan", "registry", func(ctx context.Context, emit func(string)) error {
		refs, err := s.scanImageRefs(ctx)
		if err != nil {
			return err
		}
		return s.updates.Scan(ctx, refs, emit)
	})
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"run_id": id})
}

func (s *Server) handleScanSettings(w http.ResponseWriter, r *http.Request) {
	var in docker.ScanSettings
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.updates.SaveScanSettings(r.Context(), in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"settings": s.updates.State().Settings})
}

func projectUpdate(refs projectImageRefs, results map[string]docker.ImageUpdateResult) map[string]any {
	images := []docker.ImageUpdateResult{}
	known, changed := refs.Error == "" && len(refs.Refs) > 0, false
	for _, ref := range refs.Refs {
		result, ok := results[ref]
		if !ok {
			result = docker.ImageUpdateResult{Ref: ref, Status: "unknown", Error: "尚未检查此镜像"}
		}
		images = append(images, result)
		if result.UpdateAvailable != nil && *result.UpdateAvailable {
			changed = true
		}
		if result.UpdateAvailable == nil && result.Status != "pinned" {
			known = false
		}
	}
	var available *bool
	if changed || known {
		available = &changed
	}
	return map[string]any{"update_available": available, "images": images, "error": refs.Error}
}

func (s *Server) handleComposeUpdates(w http.ResponseWriter, r *http.Request) {
	projects, err := s.compose.Scan(r.Context(), nil)
	if err != nil {
		fail(w, http.StatusBadGateway, err.Error())
		return
	}
	state := s.updates.State()
	results := map[string]docker.ImageUpdateResult{}
	for _, result := range state.Results {
		results[result.Ref] = result
	}
	rows := []map[string]any{}
	s.projectRefsMu.RLock()
	for _, project := range projects {
		refs, ok := s.projectRefs[project.Dir]
		if !ok {
			refs = projectImageRefs{Error: "等待镜像更新扫描解析项目"}
		}
		row := projectUpdate(refs, results)
		row["dir"] = project.Dir
		rows = append(rows, row)
	}
	s.projectRefsMu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]any{"projects": rows, "last_scan_at": state.LastScanAt,
		"next_scan_at": state.NextScanAt, "scanning": state.Scanning})
}

type mirrorEntry struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

// Presets are choices from the supplied monitor, not a promise of current availability.
var registryCatalog = map[string][]mirrorEntry{
	"docker_hub": {
		{"Docker Hub 官方", "https://registry-1.docker.io"},
		{"毫秒镜像（免费版）", "https://docker.1ms.run"},
		{"1Panel", "https://docker.1panel.live"},
		{"SparkCR（免费版）", "https://docker.sparkcr.cn"},
		{"耗子面板", "https://hub.rat.dev"},
		{"奶昔论坛", "https://docker-registry.nmqu.com"},
		{"厚浪云", "https://docker.hlmirror.com"},
		{"DaoCloud", "https://docker.m.daocloud.io"},
	},
	"ghcr": {
		{"GitHub GHCR 官方", "https://ghcr.io"},
		{"毫秒镜像（免费版）", "https://ghcr.1ms.run"},
		{"南京大学", "https://ghcr.nju.edu.cn"},
		{"SparkCR（免费版）", "https://ghcr.sparkcr.cn"},
		{"DockerProxy", "https://ghcr.dockerproxy.net"},
		{"DaoCloud", "https://ghcr.m.daocloud.io"},
	},
}

func (s *Server) dockerSettings(ctx context.Context) (map[string]any, error) {
	daemon, err := s.docker.DaemonSettings(ctx)
	if err != nil {
		return nil, err
	}
	return map[string]any{"config": s.updates.RegistrySettings(), "catalog": registryCatalog, "daemon": daemon,
		"scope": "应用配置：HTTP 代理用于 DockerMan 的注册表检查；拉取使用选定镜像源并回标原镜像名。Docker 守护进程的全局代理与加速源只读，此处保存不会重启或修改宿主机 Docker。"}, nil
}

func (s *Server) handleDockerSettings(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	out, err := s.dockerSettings(ctx)
	if err != nil {
		fail(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleDockerSettingsPut(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if err := decode(r, &raw); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var wrapper struct {
		Config *docker.RegistrySettings `json:"config"`
	}
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	var config docker.RegistrySettings
	if wrapper.Config != nil {
		config = *wrapper.Config
	} else if err := json.Unmarshal(raw, &config); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.updates.SaveRegistrySettings(r.Context(), config); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	out, err := s.dockerSettings(r.Context())
	if err != nil {
		// The save did commit; return its configuration rather than claim it failed.
		out = map[string]any{"config": s.updates.RegistrySettings(), "catalog": registryCatalog,
			"daemon": docker.DaemonConfig{RegistryMirrors: []string{}}, "scope": fmt.Sprintf("应用配置已保存；读取宿主机 Docker 设置失败：%s", common.Redact(err.Error()))}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) protectSelfProject(ctx context.Context, files compose.Files, dir string) error {
	project := s.compose.ProjectName(dir, files)
	if project == "dockerman" {
		return fmt.Errorf("DockerMan 自身请使用右上角专用更新入口，普通 Compose 操作会中断当前服务")
	}
	rows, err := s.docker.ListContainers(ctx)
	if err != nil {
		return err
	}
	for _, row := range rows {
		if row.Project == project && row.Protected {
			return fmt.Errorf("项目包含 DockerMan 自身，请使用右上角专用更新入口")
		}
	}
	return nil
}

func (s *Server) upPulledProject(ctx context.Context, files compose.Files, abs string, emit func(string)) error {
	return composeCmd(ctx, abs, files.Selected, files.Project, files.Profile, emit, "up", "-d", "--pull", "never")
}

// pullableRef rejects Compose-generated build names such as "myproject_web": they have no
// registry host and cannot be pulled.
func pullableRef(ref string) bool {
	domain := strings.SplitN(ref, "/", 2)[0]
	return strings.ContainsAny(domain, ".:") || domain == "localhost"
}

// newProjectRefs keeps only the references the running deployment does not already use, so a
// Compose update pulls the image that changed instead of re-fetching every service image.
func (s *Server) newProjectRefs(ctx context.Context, files compose.Files, abs string, previous []string) ([]string, error) {
	refs, err := projectImages(ctx, files, abs)
	if err != nil {
		return nil, err
	}
	if len(previous) == 0 {
		return refsToPull(refs, nil, nil), nil
	}
	images, err := s.docker.ListImages(ctx)
	if err != nil {
		return nil, err
	}
	local := map[string]string{}
	for _, image := range images {
		for _, tag := range image.RepoTags {
			local[canonicalImageRef(tag)] = image.ID
		}
	}
	return refsToPull(refs, previous, local), nil
}

// isPinnedTag reports whether a tag names an immutable version (1.25 / v2 / 16-alpine)
// rather than a moving channel such as latest, daily or nightly.
func isPinnedTag(tag string) bool {
	if tag == "" || tag == "latest" {
		return false
	}
	if strings.HasPrefix(tag, "v") {
		tag = tag[1:]
	}
	if tag == "" {
		return false
	}
	if i := strings.Index(tag, "-"); i >= 0 {
		tag = tag[:i]
	}
	for _, r := range tag {
		if (r >= '0' && r <= '9') || r == '.' {
			continue
		}
		return false
	}
	return true
}

func isPinnedRef(ref string) bool {
	if strings.Contains(ref, "@sha256:") || strings.Contains(ref, "@sha512:") {
		return true
	}
	if i := strings.LastIndex(ref, ":"); i >= 0 {
		return isPinnedTag(ref[i+1:])
	}
	return false
}

// refsToPull drops unchanged references so an update pulls only images the deployment does not
// already run. previous holds the image IDs of the running containers. Moving tags (latest,
// daily, nightly…) are always re-fetched: the registry may have repointed them.
func refsToPull(refs, previous []string, local map[string]string) []string {
	kept := make([]string, 0, len(refs))
	for _, ref := range refs {
		if !pullableRef(ref) {
			continue
		}
		if len(previous) == 0 {
			kept = append(kept, ref)
			continue
		}
		id := local[ref]
		running := false
		for _, old := range previous {
			if id != "" && old == id {
				running = true
				break
			}
		}
		if running && isPinnedRef(ref) {
			continue
		}
		kept = append(kept, ref)
	}
	return kept
}

func (s *Server) pullProject(ctx context.Context, files compose.Files, abs string, previous []string, emit func(string)) error {
	refs, err := s.newProjectRefs(ctx, files, abs, previous)
	if err != nil {
		return err
	}
	if len(refs) == 0 {
		emit("镜像引用与当前部署一致，跳过拉取")
		return nil
	}
	for _, ref := range refs {
		emit("拉取项目镜像：" + ref)
		if err := s.updates.PullImageSingle(ctx, ref, emit); err != nil {
			return err
		}
	}
	return nil
}
