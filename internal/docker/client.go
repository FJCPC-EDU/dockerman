package docker

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
	"github.com/docker/docker/api/types/events"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/client"
)

// Manager wraps the official Docker Engine client. A nil/lost connection is
// reported as data, never replaced with fabricated values.
type Manager struct {
	mu      sync.RWMutex
	cli     *client.Client
	host    string
	selfID  string // dockerman 自身容器 ID（尽力识别，用于保护）
	events  []EventRow
	onEvent func(EventRow)
}

func New() *Manager {
	host := os.Getenv("DOCKER_HOST")
	if host == "" {
		host = "unix:///var/run/docker.sock"
	}
	m := &Manager{host: host, events: []EventRow{}}
	opts := []client.Opt{client.FromEnv, client.WithAPIVersionNegotiation()}
	if headers := dockerCLIHTTPHeaders(); len(headers) > 0 {
		// Match the Docker CLI: config.json HttpHeaders accompany Engine API calls.
		// fnOS uses these headers to authorize its docker.io registry mirror.
		opts = append(opts, client.WithHTTPHeaders(headers))
		log.Printf("docker client: applying %d Docker CLI HttpHeaders (values hidden)", len(headers))
	}
	cli, err := client.NewClientWithOpts(opts...)
	if err != nil {
		log.Printf("docker client init: %v", err)
		return m
	}
	m.cli = cli
	m.detectSelf()
	return m
}

func (m *Manager) detectSelf() {
	// /proc/self/cgroup + hostname 是尽力而为；识别失败只是不做自动保护标签。
	if h, err := os.Hostname(); err == nil {
		m.selfID = h
	}
}

func (m *Manager) Close() {
	m.mu.Lock()
	if m.cli != nil {
		_ = m.cli.Close()
		m.cli = nil
	}
	m.mu.Unlock()
}

func (m *Manager) raw() (*client.Client, error) {
	m.mu.RLock()
	c := m.cli
	m.mu.RUnlock()
	if c == nil {
		return nil, errors.New("Docker 客户端未初始化")
	}
	return c, nil
}

func (m *Manager) Ping(ctx context.Context) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	_, err = c.Ping(ctx)
	return err
}

// Conn returns real connection/engine info; on failure it returns connected=false
// with a redacted error string rather than throwing.
func (m *Manager) ConnInfo(ctx context.Context) Conn {
	c, err := m.raw()
	if err != nil {
		return Conn{Connected: false, Error: err.Error()}
	}
	check, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	ping, err := c.Ping(check)
	if err != nil {
		return Conn{Connected: false, Error: redactErr(err)}
	}
	info, err := c.Info(check)
	if err != nil {
		return Conn{Connected: true, APIVersion: ping.APIVersion, Error: redactErr(err)}
	}
	ver := info.ServerVersion
	if v, err := c.ServerVersion(check); err == nil && v.Version != "" {
		ver = v.Version
	}
	return Conn{
		Connected: true, Version: ver, APIVersion: ping.APIVersion,
		Host: info.Name, OS: info.OSType, Arch: info.Architecture,
		HostCPUs: info.NCPU, HostMemory: info.MemTotal,
	}
}

type DaemonConfig struct {
	Available       bool     `json:"available"`
	RegistryMirrors []string `json:"registry_mirrors"`
	HTTPProxy       string   `json:"http_proxy"`
	HTTPSProxy      string   `json:"https_proxy"`
	NoProxy         string   `json:"no_proxy"`
}

func (m *Manager) DaemonSettings(ctx context.Context) (DaemonConfig, error) {
	c, err := m.raw()
	if err != nil {
		return DaemonConfig{}, err
	}
	info, err := c.Info(ctx)
	if err != nil {
		return DaemonConfig{}, err
	}
	mask := func(value string) string {
		if strings.Contains(value, "@") {
			return "[认证信息已隐藏]"
		}
		return common.Redact(value)
	}
	return DaemonConfig{Available: true, RegistryMirrors: append([]string{}, info.RegistryConfig.Mirrors...),
		HTTPProxy: mask(info.HTTPProxy), HTTPSProxy: mask(info.HTTPSProxy), NoProxy: info.NoProxy}, nil
}

func redactErr(err error) string {
	if err == nil {
		return ""
	}
	s := common.Redact(err.Error())
	if len(s) > 400 {
		s = s[:400] + "…"
	}
	return s
}

func (m *Manager) isProtected(c ContainerRow) bool {
	if c.ProtectedLabel() || c.Name == "dockerman" || c.Name == selfUpdateHelperName || strings.HasPrefix(c.Name, "dockerman-rollback-") {
		return true
	}
	// 自身容器：hostname 与容器 ID 前缀匹配（docker 默认 hostname=ID 前 12 位）
	if m.selfID != "" && strings.HasPrefix(c.ID, m.selfID) {
		return true
	}
	return false
}

func (m *Manager) markProtected(rows []ContainerRow) {
	for i := range rows {
		rows[i].Protected = m.isProtected(rows[i])
	}
}

// ContainerRow.ProtectedLabel reports the "dockerman" compose project / managed label.
func (c ContainerRow) ProtectedLabel() bool {
	return c.Project == "dockerman"
}

// ProjectStatus implements compose.ProjectStatus by matching the real Compose label.
func (m *Manager) ProjectStatus(ctx context.Context, project string) (running, total int, status string) {
	rows, err := m.ListContainers(ctx)
	if err != nil {
		return 0, 0, "unknown"
	}
	for _, r := range rows {
		if r.Project != project {
			continue
		}
		total++
		if r.State == "running" {
			running++
		}
	}
	switch {
	case total == 0:
		status = "stopped"
	case running == total:
		status = "running"
	case running > 0:
		status = "partial"
	default:
		status = "stopped"
	}
	return
}

// MonitorEvents keeps a bounded ring of real Docker events with reconnect and dedup.
func (m *Manager) MonitorEvents(ctx context.Context, onEvent func(EventRow)) {
	m.mu.Lock()
	m.onEvent = onEvent
	m.mu.Unlock()
	go func() {
		backoff := time.Second
		seen := map[string]time.Time{}
		for {
			if ctx.Err() != nil {
				return
			}
			c, err := m.raw()
			if err == nil {
				f := filters.NewArgs()
				f.Add("type", "container")
				evCh, errCh := c.Events(ctx, events.ListOptions{Filters: f})
				connected := true
				for connected {
					select {
					case <-ctx.Done():
						return
					case ev, ok := <-evCh:
						if !ok {
							connected = false
							break
						}
						name := ev.Actor.Attributes["name"]
						if name == "" {
							name = ev.Actor.ID
						}
						e := EventRow{Time: ev.Time, Type: string(ev.Type), Action: string(ev.Action), Name: name}
						key := fmt.Sprintf("%d|%s|%s|%s", e.Time, e.Type, e.Action, name)
						if t, dup := seen[key]; dup && time.Since(t) < 5*time.Minute {
							continue
						}
						seen[key] = time.Now()
						// 防止重连后刷屏：seen 也设上限
						if len(seen) > 500 {
							for k, v := range seen {
								if time.Since(v) > 5*time.Minute {
									delete(seen, k)
								}
							}
						}
						m.mu.Lock()
						m.events = append([]EventRow{e}, m.events...)
						if len(m.events) > 100 {
							m.events = m.events[:100]
						}
						cb := m.onEvent
						m.mu.Unlock()
						if cb != nil {
							cb(e)
						}
					case err, ok := <-errCh:
						if ok && err != nil && ctx.Err() == nil {
							log.Printf("docker events: %v", redactErr(err))
						}
						connected = false
					}
				}
			}
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 30*time.Second {
				backoff *= 2
			}
		}
	}()
}

func (m *Manager) Events() []EventRow {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]EventRow, len(m.events))
	copy(out, m.events)
	return out
}
