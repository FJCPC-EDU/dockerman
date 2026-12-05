package api

import (
	"context"
	"encoding/json"
	"io"
	"time"

	"dockerman/internal/common"
	"net/http"
	"os"
	"strconv"
	"strings"

	"dockerman/internal/compose"
)

func (s *Server) handleProjects(w http.ResponseWriter, r *http.Request) {
	list, err := s.scanProjects(r.Context())
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []compose.Project{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"root": s.compose.Root, "projects": list})
}

func (s *Server) handleProjectDetail(w http.ResponseWriter, r *http.Request) {
	dir := r.PathValue("dir")
	list, err := s.scanProjects(r.Context())
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	var found *compose.Project
	for i := range list {
		if list[i].Dir == dir {
			found = &list[i]
			break
		}
	}
	if found == nil {
		fail(w, http.StatusNotFound, "项目不存在")
		return
	}

	// Service state comes from real containers tagged with the compose project.
	projectName := found.Files.Project
	if projectName == "" {
		projectName = dir
	}
	services := []map[string]any{}
	if rows, err := s.docker.ListContainers(r.Context()); err == nil {
		for _, c := range rows {
			if c.Project != projectName {
				continue
			}
			name := c.Service
			if name == "" {
				name = c.Name
			}
			services = append(services, map[string]any{
				"name": name, "image": c.Image, "state": c.State, "status": c.Status,
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"project": *found, "services": services})
}

func (s *Server) handleConfigure(w http.ResponseWriter, r *http.Request) {
	var in compose.Files
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	files, err := s.compose.Configure(r.Context(), r.PathValue("dir"), in)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.invalidateProjectImages(r.PathValue("dir"))
	writeJSON(w, http.StatusOK, map[string]any{"files": files})
}

func (s *Server) handleFiles(w http.ResponseWriter, r *http.Request) {
	dir := r.PathValue("dir")
	abs, err := s.compose.ProjectDir(dir)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	entries, err := os.ReadDir(abs)
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	files := []map[string]any{}
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !composeFile(name) {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		files = append(files, map[string]any{
			"name": name, "size": info.Size(), "modified": info.ModTime().Unix(),
			"sensitive": strings.HasSuffix(name, ".env"),
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"files": files})
}

func composeFile(name string) bool {
	switch name {
	case "compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml",
		"compose.override.yaml", "compose.override.yml",
		"docker-compose.override.yaml", "docker-compose.override.yml":
		return true
	}
	return name == ".env" || strings.HasSuffix(name, ".env")
}

func (s *Server) handleFileGet(w http.ResponseWriter, r *http.Request) {
	v, err := s.compose.ReadFile(r.Context(), r.PathValue("dir"), r.URL.Query().Get("name"), boolParam(r, "reveal"))
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, v)
}

func (s *Server) handleFilePut(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Name     string `json:"name"`
		Content  string `json:"content"`
		BaseHash string `json:"baseHash"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	dir := r.PathValue("dir")
	backup, err := s.compose.SaveFile(r.Context(), dir, in.Name, in.Content, in.BaseHash)
	if err != nil {
		// baseHash conflicts are a 409 so the UI keeps the edited content.
		if strings.Contains(err.Error(), "外部修改") || strings.Contains(err.Error(), "重新读取") {
			fail(w, http.StatusConflict, err.Error())
			return
		}
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.invalidateProjectImages(dir)
	// SaveFile returns only the backup path; re-read for the new hash.
	v, err := s.compose.ReadFile(r.Context(), dir, in.Name, false)
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"hash": v.Hash, "backup": backup})
}

func (s *Server) handleBackups(w http.ResponseWriter, r *http.Request) {
	list, err := s.compose.Backups(r.Context(), r.PathValue("dir"))
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	if list == nil {
		list = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"backups": list})
}

func (s *Server) handleRestore(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Backup string `json:"backup"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.compose.RestoreBackup(r.Context(), r.PathValue("dir"), in.Backup); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.invalidateProjectImages(r.PathValue("dir"))
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleComposeLogs(w http.ResponseWriter, r *http.Request) {
	dir := r.PathValue("dir")
	files, abs, err := s.compose.Selection(r.Context(), dir)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	tail := common.Clamp(intParam(r, "tail", 200), 1, 2000)
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	text, err := composeCapture(ctx, abs, files.Selected, files.Project, files.Profile,
		"logs", "--no-color", "--tail", strconv.Itoa(tail))
	if err != nil {
		fail(w, http.StatusBadRequest, "读取日志失败："+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"text": text})
}

func (s *Server) handleComposePS(w http.ResponseWriter, r *http.Request) {
	files, abs, err := s.compose.Selection(r.Context(), r.PathValue("dir"))
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	text, err := composeCapture(ctx, abs, files.Selected, files.Project, files.Profile, "ps", "--all", "--format", "json")
	if err != nil {
		fail(w, http.StatusBadGateway, "读取服务状态失败："+err.Error())
		return
	}
	type service struct {
		Service string
		Name    string
		Image   string
		State   string
		Status  string
	}
	entries := []service{}
	if strings.HasPrefix(strings.TrimSpace(text), "[") {
		err = json.Unmarshal([]byte(text), &entries)
	} else {
		decoder := json.NewDecoder(strings.NewReader(text))
		for {
			var row service
			if err = decoder.Decode(&row); err != nil {
				if err == io.EOF {
					err = nil
				}
				break
			}
			entries = append(entries, row)
		}
	}
	if err != nil {
		fail(w, http.StatusBadGateway, "Compose 服务状态输出不是有效 JSON："+err.Error())
		return
	}
	services := []map[string]any{}
	for _, row := range entries {
		name := row.Service
		if name == "" {
			name = row.Name
		}
		services = append(services, map[string]any{"name": name, "image": row.Image, "state": row.State, "status": row.Status})
	}
	writeJSON(w, http.StatusOK, map[string]any{"services": services, "text": text})
}

func (s *Server) handleComposeOp(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Op   string `json:"op"`
		Tail int    `json:"tail"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if !validComposeOp(in.Op) {
		fail(w, http.StatusBadRequest, "未知 Compose 操作："+in.Op)
		return
	}
	dir := r.PathValue("dir")
	tail := in.Tail
	if tail <= 0 {
		tail = 200
	}
	tail = common.Clamp(tail, 1, 2000)

	runID, err := s.startOp(r.Context(), "compose_"+in.Op, dir, func(ctx context.Context, emit func(string)) error {
		files, abs, err := s.compose.Selection(ctx, dir)
		if err != nil {
			return err
		}
		project, profiles := files.Project, files.Profile
		if in.Op != "config" && in.Op != "pull" && in.Op != "ps" && in.Op != "logs" {
			if err := s.protectSelfProject(ctx, files, dir); err != nil {
				return err
			}
		}
		switch in.Op {
		case "config":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "config")
		case "up":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "up", "-d")
		case "start":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "start")
		case "stop":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "stop")
		case "restart":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "restart")
		case "pull":
			previous, prevErr := s.projectImageIDs(ctx, files, abs)
			if prevErr != nil {
				emit("原镜像身份读取失败，本次跳过旧镜像回收：" + common.Redact(prevErr.Error()))
				previous = nil
			}
			err = s.pullProject(ctx, files, abs, previous, emit)
		case "update":
			emit("更新流程：先 pull，再 up -d（不会自动 down，也不会删除卷）")
			err = s.updateProject(ctx, dir, files, abs, emit)
		case "down":
			emit("down 默认保留卷与项目目录，不附加 --volumes / --remove-orphans")
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "down")
		case "ps":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "ps")
		case "logs":
			err = composeCmd(ctx, abs, files.Selected, project, profiles, emit, "logs", "--no-color", "--tail", strconv.Itoa(tail))
		}
		if err != nil {
			return err
		}
		s.compose.NoteLastOp(ctx, dir, in.Op)
		return nil
	})
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": runID})
}

func validComposeOp(op string) bool {
	switch op {
	case "config", "up", "start", "stop", "restart", "pull", "update", "down", "ps", "logs":
		return true
	}
	return false
}
