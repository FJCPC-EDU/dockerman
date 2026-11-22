package api

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"

	"dockerman/internal/docker"
)

func decodeLimited(r *http.Request, out any, max int64) error {
	r.Body = http.MaxBytesReader(nil, r.Body, max)
	return json.NewDecoder(r.Body).Decode(out)
}

func (s *Server) handleContainerFiles(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	entries, err := s.docker.ListContainerFiles(r.Context(), r.PathValue("id"), p)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if entries == nil {
		entries = []docker.ContainerFileEntry{}
	}
	if p == "" {
		p = "/"
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": p, "entries": entries})
}

func (s *Server) handleContainerFileGet(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if strings.TrimSpace(p) == "" {
		fail(w, http.StatusBadRequest, "缺少文件路径")
		return
	}
	f, err := s.docker.ReadContainerFile(r.Context(), r.PathValue("id"), p)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, f)
}

func (s *Server) handleContainerFilePut(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Path          string `json:"path"`
		ContentBase64 string `json:"content_base64"`
	}
	if err := decodeLimited(r, &in, 12<<20); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(in.Path) == "" {
		fail(w, http.StatusBadRequest, "缺少文件路径")
		return
	}
	data, err := base64.StdEncoding.DecodeString(in.ContentBase64)
	if err != nil {
		data, err = base64.RawStdEncoding.DecodeString(in.ContentBase64)
	}
	if err != nil {
		fail(w, http.StatusBadRequest, "文件内容不是有效的 Base64")
		return
	}
	if len(data) > docker.ContainerFileMaxBytes {
		fail(w, http.StatusBadRequest, "文件超过 4 MiB 上限")
		return
	}
	id := r.PathValue("id")
	if err := s.docker.EnsureContainerWritable(r.Context(), id); err != nil {
		fail(w, http.StatusForbidden, err.Error())
		return
	}
	unlock, ok := s.lockResource("container_file", id)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "该容器已有文件操作正在执行，请稍后重试"})
		return
	}
	defer unlock()
	if err := s.docker.WriteContainerFile(r.Context(), id, in.Path, data); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "container.file.write", id, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": in.Path})
}

func (s *Server) handleContainerMkdir(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Path string `json:"path"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(in.Path) == "" {
		fail(w, http.StatusBadRequest, "缺少目录路径")
		return
	}
	id := r.PathValue("id")
	if err := s.docker.EnsureContainerWritable(r.Context(), id); err != nil {
		fail(w, http.StatusForbidden, err.Error())
		return
	}
	unlock, ok := s.lockResource("container_file", id)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "该容器已有文件操作正在执行，请稍后重试"})
		return
	}
	defer unlock()
	if err := s.docker.MakeContainerDir(r.Context(), id, in.Path); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "container.dir.create", id, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "path": in.Path})
}

func (s *Server) handleContainerFileDelete(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if strings.TrimSpace(p) == "" {
		fail(w, http.StatusBadRequest, "缺少文件路径")
		return
	}
	id := r.PathValue("id")
	if err := s.docker.EnsureContainerWritable(r.Context(), id); err != nil {
		fail(w, http.StatusForbidden, err.Error())
		return
	}
	unlock, ok := s.lockResource("container_file", id)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "该容器已有文件操作正在执行，请稍后重试"})
		return
	}
	defer unlock()
	if err := s.docker.DeleteContainerPath(r.Context(), id, p); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "container.file.delete", id, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleContainerExec(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Command        string `json:"command"`
		TimeoutSeconds int    `json:"timeout_seconds"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(in.Command) == "" {
		fail(w, http.StatusBadRequest, "命令不能为空")
		return
	}
	id := r.PathValue("id")
	if err := s.docker.EnsureContainerWritable(r.Context(), id); err != nil {
		fail(w, http.StatusForbidden, err.Error())
		return
	}
	if in.TimeoutSeconds <= 0 {
		in.TimeoutSeconds = 60
	}
	result, err := s.docker.RunContainerExec(r.Context(), id, in.Command, in.TimeoutSeconds)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "container.exec", id, "success")
	writeJSON(w, http.StatusOK, result)
}
