package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// Container 是容器列表的精简视图。
type Container struct {
	ID      string   `json:"Id"`
	Names   []string `json:"Names"`
	Image   string   `json:"Image"`
	ImageID string   `json:"ImageID"`
	Command string   `json:"Command"`
	Created int64    `json:"Created"`
	State   string   `json:"State"`
	Status  string   `json:"Status"`
	Ports   []Port   `json:"Ports"`
	Labels  map[string]string `json:"Labels"`
	Mounts  []Mount           `json:"Mounts"`
}

type Mount struct {
	Type        string `json:"Type"`
	Name        string `json:"Name"`
	Source      string `json:"Source"`
	Destination string `json:"Destination"`
}

type Port struct {
	IP          string `json:"IP"`
	PrivatePort int    `json:"PrivatePort"`
	PublicPort  int    `json:"PublicPort"`
	Type        string `json:"Type"`
}

func (c Container) Name() string {
	if len(c.Names) == 0 { return "" }
	return strings.TrimPrefix(c.Names[0], "/")
}

// ListContainers 返回容器列表;all=true 包含已停止的。
func (c *Client) ListContainers(ctx context.Context, all bool) ([]Container, error) {
	p := "/containers/json?all=" + strconv.FormatBool(all)
	var out []Container
	if err := c.Do(ctx, http.MethodGet, p, nil, &out); err != nil { return nil, err }
	if out == nil { out = []Container{} }
	return out, nil
}

// InspectContainer 返回容器完整信息(原样透传 JSON)。
func (c *Client) InspectContainer(ctx context.Context, id string) (json.RawMessage, error) {
	var out json.RawMessage
	err := c.Do(ctx, http.MethodGet, "/containers/"+pathSeg(id)+"/json", nil, &out)
	return out, err
}

// ContainerAction 执行 start/stop/restart/pause/unpause/kill。
func (c *Client) ContainerAction(ctx context.Context, id, action string) error {
	switch action {
	case "start", "stop", "restart", "pause", "unpause", "kill":
	default:
		return fmt.Errorf("不支持的容器操作: %s", action)
	}
	return c.Do(ctx, http.MethodPost, "/containers/"+pathSeg(id)+"/"+action+"?t=5", nil, nil)
}

// RemoveContainer 删除容器;force=true 可删除运行中的容器。
func (c *Client) RemoveContainer(ctx context.Context, id string, force bool) error {
	return c.Do(ctx, http.MethodDelete, "/containers/"+pathSeg(id)+"?force="+strconv.FormatBool(force), nil, nil)
}

// ContainerLogs 返回容器日志文本(stdout+stderr)。
func (c *Client) ContainerLogs(ctx context.Context, id string, tail int) (string, error) {
	p := "/containers/" + pathSeg(id) + "/logs?stdout=true&stderr=true&tail=" + strconv.Itoa(tail)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker"+p, nil)
	if err != nil { return "", err }
	req.URL.Path = "/" + c.APIVer + req.URL.Path
	resp, err := c.HTTP.Do(req)
	if err != nil { return "", fmt.Errorf("连接 Docker 引擎失败: %w", err) }
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil { return "", err }
	if resp.StatusCode >= 300 { return "", &Error{Status: resp.StatusCode, Message: strings.TrimSpace(string(raw))} }
	// 非 TTY 容器返回带 8 字节帧头的复用流;TTY 容器是纯文本。
	// 用 Docker 的 Content-Type 区分,避免把普通日志误当成帧解析。
	if strings.Contains(resp.Header.Get("Content-Type"), "vnd.docker.raw-stream") ||
		strings.Contains(resp.Header.Get("Content-Type"), "vnd.docker.multiplexed-stream") {
		return string(trimDockerStream(raw)), nil
	}
	return string(raw), nil
}

// Docker 的分块流每帧带 8 字节头;纯文本响应(TTY 容器)没有。
// 只有整段都能按帧解析时才剥离,否则原样返回,避免误伤普通日志。
func trimDockerStream(b []byte) []byte {
	out := make([]byte, 0, len(b))
	for i := 0; i < len(b); {
		if i+8 > len(b) { return b }
		n := int(b[i+4])<<24 | int(b[i+5])<<16 | int(b[i+6])<<8 | int(b[i+7])
		if b[i] > 2 || n < 0 || i+8+n > len(b) { return b }
		out = append(out, b[i+8:i+8+n]...)
		i += 8 + n
	}
	if len(out) == 0 { return b }
	return out
}

// ImageSummary 是镜像列表项。
type ImageSummary struct {
	ID          string            `json:"Id"`
	RepoTags    []string          `json:"RepoTags"`
	RepoDigests []string          `json:"RepoDigests"`
	Created     int64             `json:"Created"`
	Size        int64             `json:"Size"`
	Labels      map[string]string `json:"Labels"`
	Containers  int               `json:"Containers"`
}

func (i ImageSummary) Tag() string {
	if len(i.RepoTags) > 0 && i.RepoTags[0] != "<none>:<none>" { return i.RepoTags[0] }
	return strings.TrimPrefix(i.ID, "sha256:")[:12]
}

func (c *Client) ListImages(ctx context.Context) ([]ImageSummary, error) {
	var out []ImageSummary
	if err := c.Do(ctx, http.MethodGet, "/images/json", nil, &out); err != nil { return nil, err }
	if out == nil { out = []ImageSummary{} }
	return out, nil
}

func (c *Client) InspectImage(ctx context.Context, id string) (json.RawMessage, error) {
	var out json.RawMessage
	err := c.Do(ctx, http.MethodGet, "/images/"+pathSeg(id)+"/json", nil, &out)
	return out, err
}

func (c *Client) RemoveImage(ctx context.Context, id string, force bool) error {
	return c.Do(ctx, http.MethodDelete, "/images/"+pathSeg(id)+"?force="+strconv.FormatBool(force), nil, nil)
}

// TagImage 给镜像打新标签。
func (c *Client) TagImage(ctx context.Context, id, repo, tag string) error {
	q := url.Values{"repo": {repo}}
	if tag != "" { q.Set("tag", tag) }
	return c.Do(ctx, http.MethodPost, "/images/"+pathSeg(id)+"/tag?"+q.Encode(), nil, nil)
}

// PullProgress 是镜像拉取的一行进度。
type PullProgress struct {
	Status         string `json:"status"`
	ID             string `json:"id"`
	Progress       string `json:"progress"`
	ProgressDetail any    `json:"progressDetail,omitempty"`
	Error          string `json:"error,omitempty"`
}

// PullImage 拉取镜像,每行进度回调一次。fromImage 形如 repo:tag。
func (c *Client) PullImage(ctx context.Context, reference string, onLine func(PullProgress)) error {
	q := url.Values{"fromImage": {reference}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "http://docker/images/create?"+q.Encode(), nil)
	if err != nil { return err }
	req.URL.Path = "/" + c.APIVer + req.URL.Path
	cli := c.HTTP
	if c.PullHTTP != nil { cli = c.PullHTTP }
	resp, err := cli.Do(req)
	if err != nil { return fmt.Errorf("连接 Docker 引擎失败: %w", err) }
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(resp.Body)
		return &Error{Status: resp.StatusCode, Message: strings.TrimSpace(string(b))}
	}
	dec := json.NewDecoder(resp.Body)
	for {
		var p PullProgress
		if err := dec.Decode(&p); err != nil {
			if err == io.EOF { break }
			return fmt.Errorf("读取拉取进度失败: %w", err)
		}
		if p.Error != "" { return fmt.Errorf("拉取失败: %s", p.Error) }
		if onLine != nil { onLine(p) }
	}
	return nil
}

// Volume 是卷列表项。
type Volume struct {
	Name       string            `json:"Name"`
	Driver     string            `json:"Driver"`
	Mountpoint string            `json:"Mountpoint"`
	Labels     map[string]string `json:"Labels"`
	Scope      string            `json:"Scope"`
}

func (c *Client) ListVolumes(ctx context.Context) ([]Volume, error) {
	var out struct { Volumes []Volume `json:"Volumes"` }
	if err := c.Do(ctx, http.MethodGet, "/volumes", nil, &out); err != nil { return nil, err }
	if out.Volumes == nil { out.Volumes = []Volume{} }
	return out.Volumes, nil
}

func (c *Client) RemoveVolume(ctx context.Context, name string) error {
	return c.Do(ctx, http.MethodDelete, "/volumes/"+pathSeg(name), nil, nil)
}

// Network 是网络列表项。
type Network struct {
	Name       string                     `json:"Name"`
	ID         string                     `json:"Id"`
	Driver     string                     `json:"Driver"`
	Scope      string                     `json:"Scope"`
	Containers map[string]json.RawMessage `json:"Containers,omitempty"`
	IPAM       struct {
		Config []struct {
			Subnet  string `json:"Subnet"`
			Gateway string `json:"Gateway"`
		} `json:"Config"`
	} `json:"IPAM"`
}

// Subnet 返回第一个子网,没有则返回 "-"。
func (n Network) Subnet() string {
	for _, c := range n.IPAM.Config {
		if c.Subnet != "" { return c.Subnet }
	}
	return "-"
}

// Gateway 返回第一个网关,没有则返回 "-"。
func (n Network) Gateway() string {
	for _, c := range n.IPAM.Config {
		if c.Gateway != "" { return c.Gateway }
	}
	return "-"
}

func (c *Client) ListNetworks(ctx context.Context) ([]Network, error) {
	var out []Network
	if err := c.Do(ctx, http.MethodGet, "/networks", nil, &out); err != nil { return nil, err }
	if out == nil { out = []Network{} }
	return out, nil
}

func (c *Client) RemoveNetwork(ctx context.Context, id string) error {
	return c.Do(ctx, http.MethodDelete, "/networks/"+pathSeg(id), nil, nil)
}

// SystemInfo 是 /info 的精简表示。
type SystemInfo struct {
	Containers         int    `json:"Containers"`
	ContainersRunning   int    `json:"ContainersRunning"`
	ContainersPaused    int    `json:"ContainersPaused"`
	ContainersStopped   int    `json:"ContainersStopped"`
	Images             int    `json:"Images"`
	Driver             string `json:"Driver"`
	OperatingSystem    string `json:"OperatingSystem"`
	ServerVersion       string `json:"ServerVersion"`
	MemTotal           int64  `json:"MemTotal"`
	NCPU               int    `json:"NCPU"`
}

func (c *Client) Info(ctx context.Context) (SystemInfo, error) {
	var out SystemInfo
	err := c.Do(ctx, http.MethodGet, "/info", nil, &out)
	return out, err
}

func pathSeg(s string) string { return url.PathEscape(s) }
