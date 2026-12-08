package docker

import (
	"archive/tar"
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"path"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/docker/docker/api/types/container"
)

const (
	// ContainerFileMaxBytes is also enforced by the HTTP layer. Base64 expands
	// the request, so keep the decoded ceiling explicit and modest.
	ContainerFileMaxBytes   = 4 << 20
	ContainerUploadMaxBytes = 1 << 30
	containerPathTimeout    = 30 * time.Second
)

type ContainerFileEntry struct {
	Name       string `json:"name"`
	Path       string `json:"path"`
	Kind       string `json:"kind"`
	Size       int64  `json:"size"`
	Mode       string `json:"mode"`
	Modified   int64  `json:"modified"`
	LinkTarget string `json:"link_target,omitempty"`
}

type ContainerFile struct {
	Path          string `json:"path"`
	Name          string `json:"name"`
	ContentBase64 string `json:"content_base64"`
	Size          int64  `json:"size"`
	Mode          string `json:"mode"`
	Modified      int64  `json:"modified"`
	Binary        bool   `json:"binary"`
	Truncated     bool   `json:"truncated"`
}

func containerPath(p string) string {
	p = strings.TrimSpace(p)
	if p == "" {
		return "/"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return path.Clean(p)
}

func containerMode(mode uint32) string { return fmt.Sprintf("%04o", mode&0777) }

// containerArchiveReader accepts both plain tar (what CopyFromContainer
// returns on current engines) and gzip-wrapped tar from older daemons.
func containerArchiveReader(rd io.Reader) (io.ReadCloser, error) {
	br := bufio.NewReader(rd)
	magic, err := br.Peek(2)
	if err != nil && err != io.EOF {
		return nil, err
	}
	if len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		return gzip.NewReader(br)
	}
	return io.NopCloser(br), nil
}

func looksBinary(b []byte) bool {
	if !utf8.Valid(b) {
		return true
	}
	for _, c := range b {
		if c == 0 {
			return true
		}
	}
	return false
}

func stripArchivePrefix(name, root string) (string, bool) {
	name = strings.TrimPrefix(path.Clean("/"+name), "/")
	if name == "" || name == "." {
		return "", false
	}
	if root == "/" {
		return name, true
	}
	prefix := strings.TrimPrefix(root, "/")
	if name == prefix {
		return "", false
	}
	if strings.HasPrefix(name, prefix+"/") {
		return strings.TrimPrefix(name, prefix+"/"), true
	}
	// Some daemons already hand back entries relative to the requested path.
	return name, true
}

func containerFileError(err error) error {
	if err == nil {
		return nil
	}
	msg := strings.ToLower(err.Error())
	switch {
	case strings.Contains(msg, "not found") || strings.Contains(msg, "no such file"):
		return errors.New("目录或文件不存在，请返回上一级刷新")
	case strings.Contains(msg, "is not running") || strings.Contains(msg, "container is not running"):
		return errors.New("容器未运行，无法读取文件")
	}
	return err
}

func containerKindFromMode(raw uint64) string {
	switch raw & 0170000 {
	case 0040000:
		return "dir"
	case 0120000:
		return "symlink"
	case 0100000:
		return "file"
	case 0010000:
		return "link"
	default:
		return "other"
	}
}

// listContainerFilesExec asks the container's own find/stat for one directory.
// It avoids downloading the directory as a tar archive and is fast for large
// trees. Containers without a shell or BusyBox fall back to the archive path.
func (m *Manager) listContainerFilesExec(ctx context.Context, id, p string) ([]ContainerFileEntry, error) {
	cmd := fmt.Sprintf("find %s -mindepth 1 -maxdepth 1 -exec stat -c '%%n|%%f|%%s|%%a|%%Y|%%N' {} \\; 2>/dev/null", shellQuote(p))
	r, err := m.RunContainerExec(ctx, id, cmd, 20)
	if err != nil || r.TimedOut || r.ExitCode != 0 {
		return nil, errors.New("容器目录列举不可用")
	}
	entries := make([]ContainerFileEntry, 0, 32)
	for _, line := range strings.Split(strings.TrimSpace(r.Output), "\n") {
		fields := strings.SplitN(line, "|", 6)
		if len(fields) != 6 || fields[0] == "" {
			continue
		}
		full := containerPath(fields[0])
		raw, err := strconv.ParseUint(fields[1], 16, 32)
		if err != nil {
			continue
		}
		kind := containerKindFromMode(raw)
		size, _ := strconv.ParseInt(fields[2], 10, 64)
		modified, _ := strconv.ParseInt(fields[4], 10, 64)
		link := ""
		if kind == "symlink" {
			if i := strings.Index(fields[5], " -> "); i >= 0 {
				link = strings.Trim(fields[5][i+4:], "'")
			}
		}
		name := path.Base(full)
		if name == "." || name == "/" {
			continue
		}
		entries = append(entries, ContainerFileEntry{
			Name: name, Path: full, Kind: kind, Size: size, Mode: fields[3], Modified: modified, LinkTarget: link,
		})
	}
	sort.Slice(entries, func(i, j int) bool {
		if (entries[i].Kind == "dir") != (entries[j].Kind == "dir") {
			return entries[i].Kind == "dir"
		}
		return entries[i].Name < entries[j].Name
	})
	return entries, nil
}

// EnsureContainerWritable refuses mutating operations on DockerMan's own
// container or project. Reading files and logs stays available.
func (m *Manager) EnsureContainerWritable(ctx context.Context, id string) error {
	d, err := m.ContainerDetail(ctx, id)
	if err != nil {
		return err
	}
	if d.Protected {
		return errors.New("DockerMan 自身容器受保护，已拒绝写文件或执行命令")
	}
	return nil
}

func (m *Manager) ListContainerFiles(ctx context.Context, id, p string) ([]ContainerFileEntry, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	p = containerPath(p)
	ctx, cancel := context.WithTimeout(ctx, containerPathTimeout)
	defer cancel()
	stat, err := c.ContainerStatPath(ctx, id, p)
	if err != nil {
		return nil, containerFileError(err)
	}
	if !stat.Mode.IsDir() {
		return nil, errors.New("目标不是目录")
	}
	if entries, listErr := m.listContainerFilesExec(ctx, id, p); listErr == nil {
		return entries, nil
	}
	rd, _, err := c.CopyFromContainer(ctx, id, p)
	if err != nil {
		return nil, containerFileError(err)
	}
	defer rd.Close()
	archive, err := containerArchiveReader(rd)
	if err != nil {
		return nil, err
	}
	defer archive.Close()
	tr := tar.NewReader(archive)
	entries := make([]ContainerFileEntry, 0, 32)
	for {
		h, err := tr.Next()
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		rel, ok := stripArchivePrefix(h.Name, p)
		if !ok || strings.Contains(rel, "/") {
			continue
		}
		kind := "file"
		switch h.Typeflag {
		case tar.TypeDir:
			kind = "dir"
		case tar.TypeSymlink:
			kind = "symlink"
		case tar.TypeLink:
			kind = "link"
		case tar.TypeReg, tar.TypeRegA:
			kind = "file"
		default:
			kind = "other"
		}
		name := path.Base(rel)
		if name == "." || name == "/" {
			continue
		}
		entries = append(entries, ContainerFileEntry{
			Name:       name,
			Path:       path.Join(p, name),
			Kind:       kind,
			Size:       h.Size,
			Mode:       containerMode(uint32(h.Mode)),
			Modified:   h.ModTime.Unix(),
			LinkTarget: h.Linkname,
		})
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].Kind == "dir" && entries[j].Kind != "dir" {
			return true
		}
		if entries[i].Kind != "dir" && entries[j].Kind == "dir" {
			return false
		}
		return strings.ToLower(entries[i].Name) < strings.ToLower(entries[j].Name)
	})
	return entries, nil
}

func (m *Manager) ReadContainerFile(ctx context.Context, id, p string) (ContainerFile, error) {
	c, err := m.raw()
	if err != nil {
		return ContainerFile{}, err
	}
	p = containerPath(p)
	ctx, cancel := context.WithTimeout(ctx, containerPathTimeout)
	defer cancel()
	stat, err := c.ContainerStatPath(ctx, id, p)
	if err != nil {
		return ContainerFile{}, containerFileError(err)
	}
	if stat.Mode.IsDir() {
		return ContainerFile{}, errors.New("目标是目录，不能按文件读取")
	}
	rd, _, err := c.CopyFromContainer(ctx, id, p)
	if err != nil {
		return ContainerFile{}, containerFileError(err)
	}
	defer rd.Close()
	archive, err := containerArchiveReader(rd)
	if err != nil {
		return ContainerFile{}, err
	}
	defer archive.Close()
	tr := tar.NewReader(archive)
	for {
		h, nextErr := tr.Next()
		if nextErr != nil {
			return ContainerFile{}, nextErr
		}
		if h.Typeflag == tar.TypeDir {
			continue
		}
		break
	}
	limited := io.LimitReader(tr, ContainerFileMaxBytes+1)
	data, err := io.ReadAll(limited)
	if err != nil {
		return ContainerFile{}, err
	}
	truncated := len(data) > ContainerFileMaxBytes
	if truncated {
		data = data[:ContainerFileMaxBytes]
	}
	return ContainerFile{
		Path:          p,
		Name:          path.Base(p),
		ContentBase64: base64.StdEncoding.EncodeToString(data),
		Size:          stat.Size,
		Mode:          containerMode(uint32(stat.Mode)),
		Modified:      stat.Mtime.Unix(),
		Binary:        looksBinary(data),
		Truncated:     truncated,
	}, nil
}

func (m *Manager) WriteContainerFile(ctx context.Context, id, p string, data []byte) error {
	return m.WriteContainerFileReader(ctx, id, p, int64(len(data)), bytes.NewReader(data))
}

func (m *Manager) WriteContainerFileReader(ctx context.Context, id, p string, size int64, src io.Reader) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	if size < 0 || size > ContainerUploadMaxBytes {
		return fmt.Errorf("文件超过 %d MiB 上限", ContainerUploadMaxBytes>>20)
	}
	p = containerPath(p)
	if p == "/" {
		return errors.New("路径不能是根目录")
	}
	pr, pw := io.Pipe()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	writeErr := make(chan error, 1)
	go func() {
		tw := tar.NewWriter(pw)
		err := tw.WriteHeader(&tar.Header{Typeflag: tar.TypeReg, Name: path.Base(p), Mode: 0644, Size: size, ModTime: time.Now()})
		if err == nil {
			_, err = io.CopyN(tw, src, size)
		}
		if closeErr := tw.Close(); err == nil {
			err = closeErr
		}
		_ = pw.CloseWithError(err)
		writeErr <- err
	}()
	copyErr := c.CopyToContainer(ctx, id, path.Dir(p), pr, container.CopyToContainerOptions{})
	_ = pr.CloseWithError(copyErr)
	streamErr := <-writeErr
	if copyErr != nil {
		return copyErr
	}
	return streamErr
}

func (m *Manager) MakeContainerDir(ctx context.Context, id, p string) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	p = containerPath(p)
	if p == "/" {
		return errors.New("路径不能是根目录")
	}
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	hdr := &tar.Header{
		Typeflag: tar.TypeDir,
		Name:     path.Base(p) + "/",
		Mode:     0755,
		ModTime:  time.Now(),
	}
	if err := tw.WriteHeader(hdr); err != nil {
		return err
	}
	if err := tw.Close(); err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, containerPathTimeout)
	defer cancel()
	return c.CopyToContainer(ctx, id, path.Dir(p), &buf, container.CopyToContainerOptions{})
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'"
}

func (m *Manager) DeleteContainerPath(ctx context.Context, id, p string) error {
	p = containerPath(p)
	if p == "/" {
		return errors.New("不能删除容器根目录")
	}
	res, err := m.RunContainerExec(ctx, id, "rm -rf -- "+shellQuote(p), 30)
	if err != nil {
		return err
	}
	if res.ExitCode != 0 {
		return fmt.Errorf("删除失败（退出码 %d）：%s", res.ExitCode, strings.TrimSpace(res.Output))
	}
	return nil
}
