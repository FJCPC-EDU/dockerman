package compose

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"dockerman/internal/common"
)

const maxFileBytes = 2 << 20
const maxBackups = 10

func readComposeFile(name string) ([]byte, error) {
	f, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()

	b, err := io.ReadAll(io.LimitReader(f, maxFileBytes+1))
	if err != nil {
		return nil, err
	}
	if len(b) > maxFileBytes {
		return nil, fmt.Errorf("Compose 文件超过上限（%s）", common.FormatBytes(maxFileBytes))
	}
	return b, nil
}

// 备份名 <name>.<YYYYMMDD-HHMMSS.mmm>.bak；stamp 自带点，不能用 LastIndex(".") 解析。
var backupNameRE = regexp.MustCompile(`^(.+)\.\d{8}-\d{6}\.\d{3}$`)

type FileView struct {
	Name      string `json:"name"`
	Content   string `json:"content"`
	Hash      string `json:"hash"`
	Modified  int64  `json:"modified"`
	Size      int64  `json:"size"`
	Sensitive bool   `json:"sensitive"`
}

// ReadFile returns source text; sensitive .env content is hidden until reveal=true.
func (m *ManagerStore) ReadFile(ctx context.Context, dir, name string, reveal bool) (FileView, error) {
	abs, err := m.File(dir, name)
	if err != nil {
		return FileView{}, err
	}
	if !allowedFileName(name) && !strings.HasSuffix(name, ".env") && name != ".env" {
		return FileView{}, errors.New("只允许读取 Compose 主文件、override 或项目 .env")
	}
	info, err := os.Stat(abs)
	if err != nil {
		return FileView{}, err
	}
	if info.IsDir() || info.Size() > maxFileBytes {
		return FileView{}, errors.New("文件过大或不是普通文件")
	}
	b, err := readComposeFile(abs)
	if err != nil {
		return FileView{}, err
	}
	sensitive := isSensitive(name)
	v := FileView{Name: name, Hash: hashOf(b), Modified: info.ModTime().Unix(), Size: info.Size(), Sensitive: sensitive}
	if sensitive && !reveal {
		v.Content = "（敏感内容已隐藏，点击“显示敏感内容”后由管理员显式查看）"
	} else {
		v.Content = string(b)
	}
	return v, nil
}

func isSensitive(name string) bool { return name == ".env" || strings.HasSuffix(name, ".env") }

func hashOf(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

// SaveFile validates, detects external modification conflicts, backs up and atomically replaces.
func (m *ManagerStore) SaveFile(ctx context.Context, dir, name, content, baseHash string) (string, error) {
	abs, err := m.File(dir, name)
	if err != nil {
		return "", err
	}
	if !allowedFileName(name) && !isSensitive(name) {
		return "", errors.New("只允许保存 Compose 主文件、override 或项目 .env")
	}
	if len(content) > maxFileBytes {
		return "", fmt.Errorf("内容超过上限（%s）", common.FormatBytes(maxFileBytes))
	}
	newBytes := []byte(content)
	if err := ValidateContent(name, newBytes); err != nil {
		return "", fmt.Errorf("校验失败，原文件未改动：%w", err)
	}
	old, statErr := readComposeFile(abs)
	if statErr == nil {
		if baseHash == "" || hashOf(old) != baseHash {
			return "", errors.New("文件在宿主机被外部修改，已拒绝覆盖；请重新读取后再保存")
		}
	} else if !os.IsNotExist(statErr) {
		return "", statErr
	} else if baseHash != "" {
		return "", errors.New("文件已被删除或外部移动，请重新读取")
	}
	mode := os.FileMode(0644)
	if info, err := os.Stat(abs); err == nil {
		mode = info.Mode().Perm()
	}
	backup, err := m.writeBackup(dir, name, old, mode)
	if err != nil {
		return "", err
	}
	if err := atomicWriteFile(abs, newBytes, mode); err != nil {
		return "", err
	}
	m.db.Audit(ctx, "admin", "compose.save", dir+"/"+name, "success")
	return backup, nil
}

// atomicWriteFile uses an exclusively created sibling, never a predictable existing path.
func atomicWriteFile(dst string, content []byte, mode os.FileMode) error {
	f, err := os.CreateTemp(filepath.Dir(dst), ".dockerman-tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	if err = f.Chmod(mode); err == nil {
		_, err = f.Write(content)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), dst)
}

func (m *ManagerStore) writeBackup(dir, name string, old []byte, mode os.FileMode) (string, error) {
	bdir := filepath.Join(m.Root, ".dockerman-backups", dir)
	if err := os.MkdirAll(bdir, 0700); err != nil {
		return "", err
	}
	stamp := time.Now().Format("20060102-150405.000")
	rel := path.Join(".dockerman-backups", dir, name+"."+stamp+".bak")
	abs, err := m.Resolve(rel)
	if err != nil {
		return "", err
	}
	if err := os.WriteFile(abs, old, mode); err != nil {
		return "", err
	}
	entries, _ := os.ReadDir(bdir)
	if len(entries) > maxBackups {
		sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
		for _, e := range entries[:len(entries)-maxBackups] {
			_ = os.Remove(filepath.Join(bdir, e.Name()))
		}
	}
	return rel, nil
}

func (m *ManagerStore) Backups(ctx context.Context, dir string) ([]string, error) {
	rel := path.Join(".dockerman-backups", dir)
	abs, err := m.Resolve(rel)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(abs)
	if err != nil {
		if os.IsNotExist(err) {
			return []string{}, nil
		}
		return nil, err
	}
	out := []string{}
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(e.Name(), ".bak") {
			out = append(out, path.Join(rel, e.Name()))
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(out)))
	return out, nil
}

// RestoreBackup only restores configuration files; it never claims to restore DB/app state.
func (m *ManagerStore) RestoreBackup(ctx context.Context, dir, backup string) error {
	if _, err := m.ProjectDir(dir); err != nil {
		return err
	}
	if path.Dir(backup) != path.Join(".dockerman-backups", dir) || path.Clean(backup) != backup {
		return errors.New("备份路径不属于该项目")
	}
	src, err := m.Resolve(backup)
	if err != nil {
		return err
	}
	b, err := readComposeFile(src)
	if err != nil {
		return err
	}
	base := strings.TrimSuffix(filepath.Base(src), ".bak")
	mm := backupNameRE.FindStringSubmatch(base)
	if mm == nil {
		return errors.New("备份文件名无法解析")
	}
	name := mm[1]
	if !allowedFileName(name) && !isSensitive(name) {
		return errors.New("备份对应的目标文件不合法")
	}
	if err := ValidateContent(name, b); err != nil {
		return fmt.Errorf("备份内容校验失败：%w", err)
	}
	dst, err := m.File(dir, name)
	if err != nil {
		return err
	}
	mode := os.FileMode(0644)
	if info, err := os.Stat(dst); err == nil {
		mode = info.Mode().Perm()
	}
	if err := atomicWriteFile(dst, b, mode); err != nil {
		return err
	}
	m.db.Audit(ctx, "admin", "compose.restore", common.Redact(dir+"/"+name), "success")
	return nil
}
