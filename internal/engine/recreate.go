package engine

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
)

// RenameContainer 改名。
func (c *Client) RenameContainer(ctx context.Context, id, name string) error {
	q := url.Values{"name": {name}}
	return c.Do(ctx, http.MethodPost, "/containers/"+id+"/rename?"+q.Encode(), nil, nil)
}

// CreateFromInspect 用旧容器的配置创建新容器(镜像不变或已更新)。
// inspect 是 GET /containers/{id}/json 的原始响应。
func (c *Client) CreateFromInspect(ctx context.Context, inspect json.RawMessage, name string) (string, error) {
	var 旧 struct {
		Config         map[string]any `json:"Config"`
		HostConfig     map[string]any `json:"HostConfig"`
		NetworkSettings struct {
			Networks map[string]json.RawMessage `json:"Networks"`
		} `json:"NetworkSettings"`
	}
	if err := json.Unmarshal(inspect, &旧); err != nil {
		return "", fmt.Errorf("解析旧容器配置失败: %w", err)
	}
	if 旧.Config == nil || 旧.HostConfig == nil {
		return "", fmt.Errorf("旧容器配置不完整,无法安全重建")
	}

	// Config 的字段直接铺在创建请求顶层
	body := map[string]any{}
	for k, v := range 旧.Config {
		body[k] = v
	}
	body["HostConfig"] = 旧.HostConfig
	if len(旧.NetworkSettings.Networks) > 0 {
		body["NetworkingConfig"] = map[string]any{"EndpointsConfig": 旧.NetworkSettings.Networks}
	}

	raw, err := json.Marshal(body)
	if err != nil {
		return "", err
	}
	var out struct {
		ID string `json:"Id"`
	}
	q := url.Values{}
	if name != "" {
		q.Set("name", name)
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

// ContainerStats 取一次容器资源快照(单次采样,不订阅)。
func (c *Client) ContainerStats(ctx context.Context, id string) (CPUPercent float64, MemUsage, MemLimit uint64, err error) {
	var s struct {
		CPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemUsage uint64 `json:"system_cpu_usage"`
			OnlineCPUs  uint32 `json:"online_cpus"`
		} `json:"cpu_stats"`
		PreCPUStats struct {
			CPUUsage struct {
				TotalUsage uint64 `json:"total_usage"`
			} `json:"cpu_usage"`
			SystemUsage uint64 `json:"system_cpu_usage"`
		} `json:"precpu_stats"`
		MemoryStats struct {
			Usage uint64 `json:"usage"`
			Limit uint64 `json:"limit"`
			Stats struct {
				Cache uint64 `json:"cache"`
			} `json:"stats"`
		} `json:"memory_stats"`
	}
	if err := c.Do(ctx, http.MethodGet, "/containers/"+id+"/stats?stream=false&one-shot=true", nil, &s); err != nil {
		return 0, 0, 0, err
	}
	cpuDelta := float64(s.CPUStats.CPUUsage.TotalUsage) - float64(s.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(s.CPUStats.SystemUsage) - float64(s.PreCPUStats.SystemUsage)
	核数 := float64(s.CPUStats.OnlineCPUs)
	if 核数 == 0 {
		核数 = 1
	}
	if sysDelta > 0 && cpuDelta > 0 {
		CPUPercent = (cpuDelta / sysDelta) * 核数 * 100
	}
	MemUsage = s.MemoryStats.Usage
	if s.MemoryStats.Stats.Cache > 0 && MemUsage > s.MemoryStats.Stats.Cache {
		MemUsage -= s.MemoryStats.Stats.Cache
	}
	MemLimit = s.MemoryStats.Limit
	return CPUPercent, MemUsage, MemLimit, nil
}