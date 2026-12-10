package api

import (
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

type hostEntry struct {
	Name  string `json:"name"`
	Path  string `json:"path"`
	IsDir bool   `json:"is_dir"`
	Size  int64  `json:"size"`
}

// hostPath is deliberately rooted at the host directory already mounted as Compose.Root.
func (s *Server) hostPath(rel string) (string, error) { return resolveHostPath(s.compose.Root, rel) }

func resolveHostPath(rootDir, rel string) (string, error) {
	root, err := filepath.Abs(rootDir)
	if err != nil {
		return "", err
	}
	rootReal, err := filepath.EvalSymlinks(root)
	if err != nil {
		return "", err
	}
	if filepath.IsAbs(rel) {
		return "", errors.New("路径必须相对已挂载目录")
	}
	clean := filepath.Clean(filepath.FromSlash(rel))
	if clean == "." {
		clean = ""
	}
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("路径越出已挂载目录")
	}
	full := filepath.Join(rootReal, clean)
	current := rootReal
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		if part == "" {
			continue
		}
		current = filepath.Join(current, part)
		info, e := os.Lstat(current)
		if errors.Is(e, os.ErrNotExist) {
			break
		}
		if e != nil {
			return "", e
		}
		if info.Mode()&os.ModeSymlink != 0 {
			return "", errors.New("不允许通过符号链接访问宿主机文件")
		}
	}
	relCheck, err := filepath.Rel(rootReal, full)
	if err != nil || relCheck == ".." || strings.HasPrefix(relCheck, ".."+string(filepath.Separator)) {
		return "", errors.New("路径越出已挂载目录")
	}
	return full, nil
}

func (s *Server) handleHostFiles(w http.ResponseWriter, r *http.Request) {
	rel := r.URL.Query().Get("path")
	dir, err := s.hostPath(rel)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		fail(w, 404, "目录不存在")
		return
	}
	items, err := os.ReadDir(dir)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	out := make([]hostEntry, 0, len(items))
	for _, item := range items {
		if item.Type()&os.ModeSymlink != 0 {
			continue
		}
		i, e := item.Info()
		if e != nil {
			continue
		}
		p := filepath.ToSlash(filepath.Join(rel, item.Name()))
		if rel == "" {
			p = item.Name()
		}
		out = append(out, hostEntry{Name: item.Name(), Path: p, IsDir: item.IsDir(), Size: i.Size()})
	}
	writeJSON(w, 200, map[string]any{"root": s.compose.Root, "path": rel, "entries": out})
}
func (s *Server) handleHostFileDownload(w http.ResponseWriter, r *http.Request) {
	p, err := s.hostPath(r.URL.Query().Get("path"))
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	i, err := os.Stat(p)
	if err != nil || !i.Mode().IsRegular() {
		fail(w, 404, "文件不存在")
		return
	}
	// Host files are downloads, never executable content on the admin origin.
	w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": filepath.Base(p)}))
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	http.ServeFile(w, r, p)
}

// copyHostUpload always closes the file and reports overflow independently of Close.
func copyHostUpload(dst io.WriteCloser, src io.Reader, limit int64) (int64, error) {
	written, err := io.Copy(dst, io.LimitReader(src, limit+1))
	closeErr := dst.Close()
	if written > limit {
		return written, &http.MaxBytesError{Limit: limit}
	}
	if err != nil {
		return written, err
	}
	return written, closeErr
}

func (s *Server) handleHostFileUpload(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<30+(1<<20))
	mr, err := r.MultipartReader()
	if err != nil {
		fail(w, 400, "multipart 上传格式无效")
		return
	}
	var rel string
	var file *os.File
	var name string
	var partFile io.Reader
	for {
		part, e := mr.NextPart()
		if e != nil {
			break
		}
		if part.FormName() == "path" {
			b, _ := io.ReadAll(io.LimitReader(part, 4096))
			rel = strings.TrimSpace(string(b))
			_ = part.Close()
			continue
		}
		if part.FormName() == "file" {
			name = filepath.Base(part.FileName())
			partFile = part
			break
		}
		_ = part.Close()
	}
	if name == "" || name == "." || name == string(filepath.Separator) {
		fail(w, 400, "缺少文件")
		return
	}
	dir, err := s.hostPath(rel)
	if err != nil {
		fail(w, 400, err.Error())
		return
	}
	info, err := os.Stat(dir)
	if err != nil || !info.IsDir() {
		fail(w, 404, "目标目录不存在")
		return
	}
	unlock, ok := s.lockResource("host_file", dir)
	if !ok {
		fail(w, 409, "目录已有文件操作")
		return
	}
	defer unlock()
	full := filepath.Join(dir, name)
	if _, err = os.Lstat(full); err == nil {
		fail(w, 409, "目标文件已存在")
		return
	}
	file, err = os.OpenFile(full, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	written, copyErr := copyHostUpload(file, partFile, 1<<30)
	if copyErr != nil {
		_ = os.Remove(full)
		var tooLarge *http.MaxBytesError
		if errors.As(copyErr, &tooLarge) {
			fail(w, http.StatusRequestEntityTooLarge, "文件超过 1024 MiB 上限")
		} else {
			fail(w, http.StatusInternalServerError, copyErr.Error())
		}
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "host.file.upload", full, "success")
	writeJSON(w, 201, map[string]any{"path": full, "size": written})
}
