package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// composeFileNames 与 project 包保持一致。
var composeFileNames = []string{"compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"}

// 只允许 http/https/ssh 形式的仓库地址,拒绝本地路径,避免读到宿主机文件。
func validRepoURL(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", errors.New("仓库地址不能为空")
	}
	if strings.HasPrefix(raw, "git@") {
		// git@host:owner/repo.git
		if !regexp.MustCompile(`^git@[\w.\-]+:[\w.\-/]+$`).MatchString(raw) {
			return "", errors.New("SSH 仓库地址格式不正确")
		}
		return raw, nil
	}
	u, err := url.Parse(raw)
	if err != nil {
		return "", errors.New("仓库地址无法解析")
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", errors.New("只支持 http/https/ssh 形式的仓库地址")
	}
	if u.Host == "" {
		return "", errors.New("仓库地址缺少主机名")
	}
	return u.String(), nil
}

// importProject 从 Git 仓库导入一个编排项目。
func (s *Server) importProject(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL    string `json:"url"`
		Name   string `json:"name"`
		Branch string `json:"branch"`
		Subdir string `json:"subdir"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	仓库, err := validRepoURL(req.URL)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	// 项目名:未指定时取仓库名
	项目名 := strings.TrimSpace(req.Name)
	if 项目名 == "" {
		项目名 = strings.TrimSuffix(filepath.Base(strings.TrimSuffix(仓库, ".git")), "/")
	}
	if !validProjectName(项目名) {
		writeError(w, http.StatusBadRequest, "项目名不合法:只能包含字母、数字、点、下划线、短横线")
		return
	}
	if _, err := s.Projects.Get(项目名); err == nil {
		writeError(w, http.StatusConflict, "同名项目已存在")
		return
	}

	内容, 文件名, err := s.cloneCompose(r.Context(), 仓库, req.Branch, req.Subdir)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if _, err := s.Projects.Create(项目名, string(内容)); err != nil {
		writeError(w, http.StatusInternalServerError, "写入项目失败: "+err.Error())
		return
	}
	_ = s.Store.SetRemark(项目名, "从 "+仓库+" 导入")
	_ = s.Store.SetGitSource(项目名, req.URL, req.Branch, req.Subdir)
	_ = s.Store.AddSnapshot(项目名, string(内容), hashOf(string(内容)))

	writeJSON(w, http.StatusCreated, map[string]any{
		"message": "项目已导入",
		"name":    项目名,
		"file":    文件名,
		"docs":    "仓库只导入了 compose 文件;若项目依赖同目录的其他文件(如 .env、配置),请把它们复制到项目目录",
	})
}

// cloneCompose 克隆仓库并读出 compose 文件内容,导入与同步共用。
func (s *Server) cloneCompose(ctx context.Context, 仓库, 分支, 子目录 string) ([]byte, string, error) {
	git路径, err := findGit()
	if err != nil {
		return nil, "", err
	}
	临时, err := os.MkdirTemp(s.DataDir, ".import-*")
	if err != nil {
		return nil, "", err
	}
	defer os.RemoveAll(临时)

	args := []string{"clone", "--depth", "1"}
	if b := strings.TrimSpace(分支); b != "" {
		args = append(args, "-b", b)
	}
	args = append(args, 仓库, 临时)
	cmd := exec.CommandContext(ctx, git路径, args...)
	cmd.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	if out, err := cmd.CombinedOutput(); err != nil {
		return nil, "", errors.New("克隆失败: " + strings.TrimSpace(string(out)))
	}

	根 := 临时
	if sub := strings.Trim(strings.TrimSpace(子目录), "/"); sub != "" {
		if !filepath.IsLocal(sub) {
			return nil, "", errors.New("子目录不合法")
		}
		根 = filepath.Join(临时, sub)
	}
	for _, n := range composeFileNames {
		p := filepath.Join(根, n)
		if info, err := os.Stat(p); err == nil && !info.IsDir() {
			内容, err := os.ReadFile(p)
			if err != nil {
				return nil, "", err
			}
			return 内容, filepath.Base(p), nil
		}
	}
	return nil, "", errors.New("仓库里没有找到 compose 文件(compose.yaml / docker-compose.yml 等)")
}

// syncComposeFromGit 用记录的 Git 来源重新拉取并覆盖 compose。
func (s *Server) syncComposeFromGit(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	if _, err := s.Projects.Get(名); err != nil {
		writeError(w, http.StatusNotFound, "项目不存在")
		return
	}
	源, ok := s.Store.GitSource(名)
	if !ok {
		writeError(w, http.StatusBadRequest, "这个项目没有记录 Git 来源,无法同步")
		return
	}
	旧, err := s.Projects.ReadCompose(名)
	if err == nil {
		_ = s.Store.AddSnapshot(名, 旧, hashOf(旧)) // 同步前留历史,可回滚
	}
	内容, 文件名, err := s.cloneCompose(r.Context(), 源.GitURL, 源.GitBranch, 源.GitSubdir)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	if err := s.Projects.SaveCompose(名, string(内容)); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	_ = s.Store.AddSnapshot(名, string(内容), hashOf(string(内容)))
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "已从 Git 同步最新 compose",
		"source":  源.GitURL, "file": 文件名,
	})
}

// getGitSource 返回项目的 Git 来源(前端据此显示同步按钮)。
func (s *Server) getGitSource(w http.ResponseWriter, r *http.Request) {
	源, ok := s.Store.GitSource(r.PathValue("name"))
	writeJSON(w, http.StatusOK, map[string]any{
		"url": 源.GitURL, "branch": 源.GitBranch, "subdir": 源.GitSubdir, "hasSource": ok,
	})
}

func validProjectName(n string) bool {
	if len(n) == 0 || len(n) > 64 {
		return false
	}
	return regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`).MatchString(n)
}

// findGit 优先用 PATH 里的 git;Windows 上再回退到便携版 MinGit。
func findGit() (string, error) {
	if p, err := exec.LookPath("git"); err == nil {
		return p, nil
	}
	if 本地 := os.Getenv("LOCALAPPDATA"); 本地 != "" {
		p := filepath.Join(本地, "mingit", "cmd", "git.exe")
		if _, err := os.Stat(p); err == nil {
			return p, nil
		}
	}
	return "", errors.New("未找到 git 命令,无法导入;请在镜像内安装 git 或设置 PATH")
}

func hashOf(s string) string {
	h := sha256.Sum256([]byte(s))
	return hex.EncodeToString(h[:8])
}

// getRemark 返回项目备注。
func (s *Server) getRemark(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	备注 := s.Store.Remarks()
	writeJSON(w, http.StatusOK, map[string]string{"remark": 备注[名].Remark})
}

// putRemark 保存项目备注。
func (s *Server) putRemark(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	var req struct {
		Remark string `json:"remark"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.SetRemark(名, req.Remark); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "备注已保存"})
}

// listHistory 返回项目的配置历史(不含正文,列表用)。
func (s *Server) listHistory(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	snaps := s.Store.Snapshots(名)
	出 := make([]map[string]any, 0, len(snaps))
	for _, snap := range snaps {
		行 := map[string]any{
			"id": snap.ID, "hash": snap.Hash,
			"createdAt": snap.CreatedAt, "size": len(snap.Content),
		}
		出 = append(出, 行)
	}
	writeJSON(w, http.StatusOK, 出)
}

// getHistory 返回某份快照的正文。
func (s *Server) getHistory(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的快照 ID")
		return
	}
	snap, ok := s.Store.SnapshotByID(id)
	if !ok {
		writeError(w, http.StatusNotFound, "快照不存在")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": snap.ID, "project": snap.Project, "content": snap.Content, "createdAt": snap.CreatedAt,
	})
}

// restoreHistory 把某份快照写回项目 compose。
func (s *Server) restoreHistory(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的快照 ID")
		return
	}
	snap, ok := s.Store.SnapshotByID(id)
	if !ok || snap.Project != 名 {
		writeError(w, http.StatusNotFound, "快照不存在")
		return
	}
	// 恢复前先把当前内容存一份,防止误操作丢失
	if 当前, err := s.Projects.ReadCompose(名); err == nil {
		_ = s.Store.AddSnapshot(名, 当前, hashOf(当前))
	}
	if err := s.Projects.SaveCompose(名, snap.Content); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "已恢复到该版本", "content": snap.Content})
}

// projectLogs 返回 docker compose logs 的输出。
func (s *Server) projectLogs(w http.ResponseWriter, r *http.Request) {
	名 := r.PathValue("name")
	p, err := s.Projects.Get(名)
	if err != nil {
		writeError(w, http.StatusNotFound, "项目不存在")
		return
	}
	if _, err := exec.LookPath("docker"); err != nil {
		writeError(w, http.StatusBadRequest, "未找到 docker 命令")
		return
	}
	尾数 := 200
	if v := r.URL.Query().Get("tail"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= 5000 {
			尾数 = n
		}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "docker", "compose", "-p", p.Name, "-f", p.ComposeFile,
		"logs", "--no-color", "--tail", strconv.Itoa(尾数))
	cmd.Dir = filepath.Dir(p.ComposeFile)
	out, err := cmd.CombinedOutput()
	if err != nil && len(out) == 0 {
		writeError(w, http.StatusBadGateway, "读取日志失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"project": p.Name,
		"logs":    string(out),
		"tail":    尾数,
	})
}

// applySnapshot 在保存 compose 时自动留一份历史。
func (s *Server) applySnapshot(name, content string) {
	if strings.TrimSpace(content) == "" {
		return
	}
	_ = s.Store.AddSnapshot(name, content, hashOf(content))
}