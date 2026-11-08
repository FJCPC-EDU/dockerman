package engine

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
)

// DaemonConfigPath 返回 Docker daemon.json 路径。允许用 DOCKER_DAEMON_CONFIG 覆盖。
func DaemonConfigPath() string {
	if p := strings.TrimSpace(os.Getenv("DOCKER_DAEMON_CONFIG")); p != "" {
		return p
	}
	return "/etc/docker/daemon.json"
}

// DaemonConfig 是本工具会读写的 daemon.json 子集。
type DaemonConfig struct {
	RegistryMirrors []string          `json:"registry-mirrors,omitempty"`
	Proxies         map[string]string `json:"proxies,omitempty"`
	Raw             map[string]any    `json:"-"`
}

// ReadDaemonConfig 读取 daemon.json;文件不存在时返回空配置且 Writable 由调用方判断。
func ReadDaemonConfig() (DaemonConfig, string, error) {
	path := DaemonConfigPath()
	b, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return DaemonConfig{Raw: map[string]any{}}, path, nil
	}
	if err != nil {
		return DaemonConfig{Raw: map[string]any{}}, path, err
	}
	raw := map[string]any{}
	if len(b) > 0 {
		if err := json.Unmarshal(b, &raw); err != nil {
			return DaemonConfig{Raw: map[string]any{}}, path, err
		}
	}
	c := DaemonConfig{Raw: raw}
	if v, ok := raw["registry-mirrors"].([]any); ok {
		for _, item := range v {
			if s, ok := item.(string); ok {
				c.RegistryMirrors = append(c.RegistryMirrors, s)
			}
		}
	}
	if v, ok := raw["proxies"].(map[string]any); ok {
		c.Proxies = map[string]string{}
		for k, item := range v {
			if s, ok := item.(string); ok {
				c.Proxies[k] = s
			}
		}
	}
	return c, path, nil
}

// DaemonConfigWritable 判断能否就地修改 daemon.json(容器里通常不可写)。
func DaemonConfigWritable() (bool, string) {
	path := DaemonConfigPath()
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false, "目录不可创建: " + err.Error()
	}
	f, err := os.CreateTemp(dir, ".dockerman-probe-*")
	if err != nil {
		return false, "目录不可写(Docker 方式运行时需要额外挂载 " + dir + ")"
	}
	name := f.Name()
	_ = f.Close()
	_ = os.Remove(name)
	return true, ""
}

// SaveDaemonConfig 原子写入 registry-mirrors 与 proxies,保留文件里其他键。
func SaveDaemonConfig(mirrors []string, proxies map[string]string) error {
	path := DaemonConfigPath()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	raw := map[string]any{}
	if b, err := os.ReadFile(path); err == nil && len(b) > 0 {
		if err := json.Unmarshal(b, &raw); err != nil {
			return errors.New("现有 daemon.json 不是合法 JSON,已中止写入: " + err.Error())
		}
	} else if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}

	// 镜像加速:传空切片表示清空该键
	if mirrors == nil {
		delete(raw, "registry-mirrors")
	} else {
		raw["registry-mirrors"] = mirrors
	}
	// 代理:全部为空则删除
	有效 := map[string]string{}
	for _, k := range []string{"http-proxy", "https-proxy", "no-proxy"} {
		if v := strings.TrimSpace(proxies[k]); v != "" {
			有效[k] = v
		}
	}
	if len(有效) == 0 {
		delete(raw, "proxies")
	} else {
		raw["proxies"] = 有效
	}

	data, err := json.MarshalIndent(raw, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".daemon-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if info, err := os.Stat(path); err == nil {
		_ = os.Chmod(tmpName, info.Mode().Perm())
	} else {
		_ = os.Chmod(tmpName, 0o644)
	}
	return os.Rename(tmpName, path)
}

// 引擎实际生效的镜像加速(来自 /info)
type infoRegistry struct {
	RegistryConfig struct {
		Mirrors []string `json:"Mirrors"`
	} `json:"RegistryConfig"`
}

// EffectiveMirrors 读取引擎当前生效的 registry mirrors。
func (c *Client) EffectiveMirrors(ctx context.Context) []string {
	var out infoRegistry
	if err := c.Do(ctx, "GET", "/info", nil, &out); err != nil {
		return nil
	}
	return out.RegistryConfig.Mirrors
}
