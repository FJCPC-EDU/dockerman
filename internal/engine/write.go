package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
)

// CreateContainerRequest 是创建容器的最小参数集。
type CreateContainerRequest struct {
	Name    string   `json:"name"`
	Image   string   `json:"image"`
	Ports   []string `json:"ports"`   // 形如 "8080:80"
	Env     []string `json:"env"`     // 形如 "KEY=VALUE"
	Command []string `json:"command"` // 覆盖 CMD
	Restart string   `json:"restart"` // no / always / unless-stopped
	Volumes []string `json:"volumes"` // 形如 "host:container" 或 "name:container"
}

// CreateContainer 创建容器并返回其 ID。
func (c *Client) CreateContainer(ctx context.Context, req CreateContainerRequest) (string, error) {
	if req.Image == "" {
		return "", &Error{Status: 400, Message: "镜像不能为空"}
	}
	portBindings := map[string][]map[string]string{}
	exposed := map[string]struct{}{}
	for _, p := range req.Ports {
		host, container, ok := splitPort(p)
		if !ok {
			continue
		}
		key := container + "/tcp"
		exposed[key] = struct{}{}
		portBindings[key] = append(portBindings[key], map[string]string{"HostPort": host})
	}
	mounts := make([]map[string]string, 0, len(req.Volumes))
	for _, v := range req.Volumes {
		host, target, ok := splitPort(v)
		if !ok {
			continue
		}
		kind := "volume"
		if len(host) > 0 && (host[0] == '/' || host[0] == '.') {
			kind = "bind"
		}
		mounts = append(mounts, map[string]string{"Type": kind, "Source": host, "Target": target})
	}
	body := map[string]any{
		"Image":        req.Image,
		"Env":          req.Env,
		"ExposedPorts": exposed,
		"HostConfig": map[string]any{
			"PortBindings": portBindings,
			"RestartPolicy": map[string]string{
				"Name": orDefault(req.Restart, "no"),
			},
			"Mounts": mounts,
		},
	}
	if len(req.Command) > 0 {
		body["Cmd"] = req.Command
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	var out struct {
		ID       string   `json:"Id"`
		Warnings []string `json:"Warnings"`
	}
	q := url.Values{}
	if req.Name != "" {
		q.Set("name", req.Name)
	}
	path := "/containers/create"
	if len(q) > 0 {
		path += "?" + q.Encode()
	}
	if err := c.Do(ctx, http.MethodPost, path, bytes.NewReader(raw), &out); err != nil {
		return "", err
	}
	return out.ID, nil
}

// CreateVolume 创建数据卷。
func (c *Client) CreateVolume(ctx context.Context, name, driver string) error {
	body, _ := json.Marshal(map[string]any{"Name": name, "Driver": orDefault(driver, "local")})
	return c.Do(ctx, http.MethodPost, "/volumes/create", bytes.NewReader(body), nil)
}

// CreateNetwork 创建网络。
func (c *Client) CreateNetwork(ctx context.Context, name, driver, subnet, gateway string) error {
	body := map[string]any{"Name": name, "Driver": orDefault(driver, "bridge")}
	if subnet != "" || gateway != "" {
		cfg := map[string]string{}
		if subnet != "" {
			cfg["Subnet"] = subnet
		}
		if gateway != "" {
			cfg["Gateway"] = gateway
		}
		body["IPAM"] = map[string]any{"Driver": "default", "Config": []map[string]string{cfg}}
	}
	raw, _ := json.Marshal(body)
	return c.Do(ctx, http.MethodPost, "/networks/create", bytes.NewReader(raw), nil)
}

// PruneResult 是清理接口的返回。
type PruneResult struct {
	Deleted       []string `json:"Deleted"`
	SpaceReclaimed uint64  `json:"SpaceReclaimed"`
}

// Prune 按类型清理未使用资源: containers / images / volumes / networks / build。
func (c *Client) Prune(ctx context.Context, kind string) (PruneResult, error) {
	path := map[string]string{
		"containers": "/containers/prune",
		"images":     "/images/prune",
		"volumes":    "/volumes/prune",
		"networks":   "/networks/prune",
		"build":      "/build/prune",
	}[kind]
	if path == "" {
		return PruneResult{}, &Error{Status: 400, Message: "不支持的清理类型: " + kind}
	}
	var out PruneResult
	err := c.Do(ctx, http.MethodPost, path, nil, &out)
	return out, err
}

// PruneBuild 清理构建缓存;all=true 时连仍在使用的缓存一起清。
func (c *Client) PruneBuild(ctx context.Context, all bool) (PruneResult, error) {
	path := "/build/prune"
	if all { path += "?all=true" }
	var out PruneResult
	err := c.Do(ctx, http.MethodPost, path, nil, &out)
	return out, err
}

func splitPort(s string) (string, string, bool) {
	for i := 0; i < len(s); i++ {
		if s[i] == ':' {
			return s[:i], s[i+1:], true
		}
	}
	return "", "", false
}

func orDefault(v, def string) string {
	if v == "" {
		return def
	}
	return v
}