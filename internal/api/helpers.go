package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os/exec"
	"strconv"
	"strings"
	"time"

	"dockerman/internal/common"
)

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]any{"error": msg})
}

func decode(r *http.Request, out any) error {
	r.Body = http.MaxBytesReader(nil, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(out); err != nil {
		return fmt.Errorf("请求体无效：%w", err)
	}
	return nil
}

func intParam(r *http.Request, name string, def int) int {
	s := r.URL.Query().Get(name)
	if s == "" {
		return def
	}
	n, err := strconv.Atoi(s)
	if err != nil {
		return def
	}
	return n
}

func boolParam(r *http.Request, name string) bool {
	s := strings.ToLower(r.URL.Query().Get(name))
	return s == "1" || s == "true" || s == "yes"
}

func parseCreated(s string) int64 {
	if s == "" {
		return 0
	}
	if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
		return t.Unix()
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.Unix()
	}
	if n, err := strconv.ParseInt(s, 10, 64); err == nil {
		return n
	}
	return 0
}

// nullDisk keeps the contract's number|null fields when Docker is unavailable.
func nullDisk() map[string]any {
	return map[string]any{
		"available": false, "images_bytes": nil, "containers_bytes": nil,
		"volumes_bytes": nil, "build_cache_bytes": nil, "reclaimable_bytes": nil,
		"note": "Docker 存储占用（非宿主机整个磁盘）", "error": "",
	}
}

func diskMap(available bool, images, containers, volumes, cache, reclaim int64, note, errText string) map[string]any {
	return map[string]any{
		"available": available, "images_bytes": images, "containers_bytes": containers,
		"volumes_bytes": volumes, "build_cache_bytes": cache, "reclaimable_bytes": reclaim,
		"note": note, "error": errText,
	}
}

func statsMap(available bool, cpu *float64, mem, limit *uint64, rx, tx, ior, iow uint64, scope string) map[string]any {
	return map[string]any{
		"available": available, "cpu_percent": cpu, "mem_bytes": mem, "mem_limit": limit,
		"net_rx": rx, "net_tx": tx, "io_read": ior, "io_write": iow, "scope": scope,
	}
}

func derefU(v *uint64) uint64 {
	if v == nil {
		return 0
	}
	return *v
}

func derefF(v *float64) float64 {
	if v == nil {
		return 0
	}
	return *v
}

// composeArgs builds an explicit argument array. No shell, no interpolation.
func composeArgs(abs string, files []string, project string, profiles []string, extra ...string) ([]string, error) {
	if abs == "" || len(files) == 0 {
		return nil, errors.New("未确认 Compose 文件组合")
	}
	args := []string{"compose"}
	if project != "" {
		args = append(args, "-p", project)
	}
	args = append(args, "--project-directory", abs)
	for _, f := range files {
		args = append(args, "-f", f)
	}
	for _, p := range profiles {
		if p != "" {
			args = append(args, "--profile", p)
		}
	}
	return append(args, extra...), nil
}

// composeCmd streams combined output line by line into the run log.
func composeCmd(ctx context.Context, abs string, files []string, project string, profiles []string, emit func(string), extra ...string) error {
	args, err := composeArgs(abs, files, project, profiles, extra...)
	if err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Dir = abs
	emit("$ docker " + strings.Join(args, " "))
	out := &lineWriter{emit: emit}
	errW := &lineWriter{emit: emit}
	cmd.Stdout, cmd.Stderr = out, errW
	err = cmd.Run()
	out.flush()
	errW.flush()
	if err != nil {
		return fmt.Errorf("Compose 执行失败：%w", err)
	}
	return nil
}

// composeCapture returns redacted combined output for synchronous read-only ops.
func composeCapture(ctx context.Context, abs string, files []string, project string, profiles []string, extra ...string) (string, error) {
	args, err := composeArgs(abs, files, project, profiles, extra...)
	if err != nil {
		return "", err
	}
	cmd := exec.CommandContext(ctx, "docker", args...)
	cmd.Dir = abs
	stdout, stderr := &common.BoundedLog{}, &common.BoundedLog{}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	if err := cmd.Run(); err != nil {
		return common.Redact(stdout.String()), fmt.Errorf("%w: %s", err, common.Redact(stderr.String()))
	}
	if stdout.Total() > stdout.Bytes() {
		return common.Redact(stdout.String()), errors.New("Compose 输出超过 256 KiB，请使用执行日志查看")
	}
	return common.Redact(stdout.String()), nil
}

type lineWriter struct {
	emit func(string)
	buf  []byte
}

func (w *lineWriter) Write(p []byte) (int, error) {
	w.buf = append(w.buf, p...)
	for {
		i := -1
		for j, b := range w.buf {
			if b == '\n' || b == '\r' {
				i = j
				break
			}
		}
		if i < 0 {
			break
		}
		line := string(w.buf[:i])
		w.buf = w.buf[i+1:]
		if strings.TrimSpace(line) != "" {
			w.emit(line)
		}
	}
	if len(w.buf) > 64<<10 {
		w.emit(string(w.buf))
		w.buf = nil
	}
	return len(p), nil
}

func (w *lineWriter) flush() {
	if len(w.buf) > 0 {
		w.emit(string(w.buf))
		w.buf = nil
	}
}
