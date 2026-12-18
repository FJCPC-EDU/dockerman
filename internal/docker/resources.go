package docker

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/api/types/volume"
	"github.com/docker/docker/pkg/stdcopy"
)

const labelProject = "com.docker.compose.project"
const labelService = "com.docker.compose.service"

// ---- containers ----

func (m *Manager) ListContainers(ctx context.Context) ([]ContainerRow, error) {
	return m.listContainers(ctx, false)
}

func (m *Manager) ListContainersWithSize(ctx context.Context) ([]ContainerRow, error) {
	return m.listContainers(ctx, true)
}

func (m *Manager) listContainers(ctx context.Context, size bool) ([]ContainerRow, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	list, err := c.ContainerList(ctx, container.ListOptions{All: true, Size: size})
	if err != nil {
		return nil, err
	}
	out := make([]ContainerRow, 0, len(list))
	for _, x := range list {
		name := ""
		if len(x.Names) > 0 {
			name = strings.TrimPrefix(x.Names[0], "/")
		}
		health := "none"
		st := x.Status
		switch {
		case strings.Contains(st, "(health: starting)"), strings.Contains(st, "(starting)"):
			health = "starting"
		case strings.Contains(st, "unhealthy"):
			health = "unhealthy"
		case strings.Contains(st, "healthy"):
			health = "healthy"
		}
		r := ContainerRow{
			ID: x.ID, ShortID: common.ShortID(x.ID), Name: name, Image: x.Image, ImageID: x.ImageID,
			State: x.State, Status: st, Health: health, Created: x.Created,
			Project: x.Labels[labelProject], Service: x.Labels[labelService],
			Ports: portsFromSummary(x.Ports, x.ID, name, x.State, x.Labels[labelProject], x.Labels[labelService]),
		}
		if size && x.SizeRw >= 0 {
			r.SizeRw = &x.SizeRw
		}
		out = append(out, r)
	}
	m.markProtected(out)
	return out, nil
}

func portsFromSummary(ports []types.Port, id, name, state, project, service string) []PortRow {
	out := []PortRow{}
	for _, p := range ports {
		kind := "published"
		if p.PublicPort == 0 {
			kind = "exposed"
		}
		if state != "running" {
			kind = "config"
		}
		ip := p.IP
		if ip == "" && p.PublicPort != 0 {
			ip = "0.0.0.0"
		}
		out = append(out, PortRow{
			ContainerID: id, ContainerName: name, Project: project, Service: service, State: state,
			HostIP: ip, HostPort: p.PublicPort, ContainerPort: p.PrivatePort, Protocol: p.Type, Kind: kind,
		})
	}
	return out
}

func (m *Manager) ContainerDetail(ctx context.Context, id string) (ContainerDetail, error) {
	c, err := m.raw()
	if err != nil {
		return ContainerDetail{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	j, err := c.ContainerInspect(ctx, id)
	if err != nil {
		return ContainerDetail{}, err
	}
	d := ContainerDetail{Networks: map[string]any{}, Labels: map[string]string{}, RestartPolicy: map[string]any{}, Env: []map[string]string{}}
	if j.ContainerJSONBase != nil {
		d.ID, d.Name, d.Image, d.Created, d.Command = j.ID, strings.TrimPrefix(j.Name, "/"), j.Image, j.Created, strings.TrimSpace(j.Path+" "+strings.Join(j.Args, " "))
		if j.State != nil {
			d.State = j.State.Status
			d.Health = "none"
			if j.State.Health != nil {
				d.Health = j.State.Health.Status
			}
		}
		if j.HostConfig != nil {
			d.RestartPolicy = map[string]any{"name": string(j.HostConfig.RestartPolicy.Name), "maximum_retry_count": j.HostConfig.RestartPolicy.MaximumRetryCount, "network_mode": string(j.HostConfig.NetworkMode)}
		}
	}
	d.Status = d.State
	if j.Config != nil {
		for k, v := range j.Config.Labels {
			d.Labels[k] = v
		}
		d.ComposeProject = j.Config.Labels[labelProject]
		for _, e := range j.Config.Env {
			kv := strings.SplitN(e, "=", 2)
			d.Env = append(d.Env, map[string]string{"key": kv[0], "value_masked": "***"})
		}
	}
	for _, mp := range j.Mounts {
		d.Mounts = append(d.Mounts, map[string]any{"type": string(mp.Type), "name": mp.Name, "source": common.Redact(mp.Source), "destination": mp.Destination, "driver": mp.Driver, "mode": mp.Mode, "rw": mp.RW})
	}
	if j.NetworkSettings != nil {
		for name, ep := range j.NetworkSettings.Networks {
			if ep == nil {
				continue
			}
			d.Networks[name] = map[string]any{"ip_address": ep.IPAddress, "gateway": ep.Gateway, "mac_address": ep.MacAddress}
		}
		for port, bindings := range j.NetworkSettings.Ports {
			proto := port.Proto()
			var cpNum uint16
			_, _ = fmt.Sscanf(port.Port(), "%d", &cpNum)
			if len(bindings) == 0 {
				d.Ports = append(d.Ports, PortRow{ContainerID: d.ID, ContainerName: d.Name, Project: d.ComposeProject, State: d.State, HostIP: "-", ContainerPort: cpNum, Protocol: proto, Kind: "exposed"})
				continue
			}
			for _, b := range bindings {
				var hp uint16
				_, _ = fmt.Sscanf(b.HostPort, "%d", &hp)
				kind := "published"
				if d.State != "running" {
					kind = "config"
				}
				ip := b.HostIP
				if ip == "" {
					ip = "0.0.0.0"
				}
				d.Ports = append(d.Ports, PortRow{ContainerID: d.ID, ContainerName: d.Name, Project: d.ComposeProject, State: d.State, HostIP: ip, HostPort: hp, ContainerPort: cpNum, Protocol: proto, Kind: kind})
			}
		}
	}
	m.mu.RLock()
	self := m.selfID
	m.mu.RUnlock()
	d.Protected = d.ComposeProject == "dockerman" || d.Name == "dockerman" || (self != "" && strings.HasPrefix(d.ID, self))
	return d, nil
}

// ContainerOp refuses protected containers and a running removal without force.
func (m *Manager) ContainerOp(ctx context.Context, id, op string, force bool) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	j, err := c.ContainerInspect(ctx, id)
	if err != nil {
		return fmt.Errorf("容器不存在或无法读取：%w", err)
	}
	name := strings.TrimPrefix(j.Name, "/")
	project := ""
	if j.Config != nil {
		project = j.Config.Labels[labelProject]
	}
	m.mu.RLock()
	self := m.selfID
	m.mu.RUnlock()
	if m.isProtected(ContainerRow{ID: id, Name: name, Project: project}) || (self != "" && strings.HasPrefix(id, self)) {
		return errors.New("DockerMan 自身或其所属项目受保护，已拒绝该操作")
	}
	running := j.State != nil && j.State.Running
	switch op {
	case "start":
		return c.ContainerStart(ctx, id, container.StartOptions{})
	case "stop":
		return c.ContainerStop(ctx, id, container.StopOptions{})
	case "restart":
		return c.ContainerRestart(ctx, id, container.StopOptions{})
	case "remove":
		if running && !force {
			return errors.New("容器正在运行，请先停止或在确认框中单独勾选强制删除（不会连带删除数据卷）")
		}
		return c.ContainerRemove(ctx, id, container.RemoveOptions{Force: force, RemoveVolumes: false})
	default:
		return errors.New("不支持的容器操作")
	}
}

// ContainerLogs returns bounded tail lines, demultiplexing Docker's 8-byte frames.
func (m *Manager) ContainerLogs(ctx context.Context, id string, tail int, timestamps bool) ([]string, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	tty := false
	if j, e := c.ContainerInspect(ctx, id); e == nil && j.Config != nil {
		tty = j.Config.Tty
	}
	r, err := c.ContainerLogs(ctx, id, container.LogsOptions{ShowStdout: true, ShowStderr: true, Tail: fmt.Sprint(common.Clamp(tail, 1, 2000)), Timestamps: timestamps})
	if err != nil {
		return nil, err
	}
	defer r.Close()
	b, _ := io.ReadAll(io.LimitReader(r, 1<<20))
	if tty {
		return plainLogLines(b, 2000), nil
	}
	return decodeLogLines(b, 2000), nil
}

// StreamLogs emits SSE data lines from a follow stream until the caller stops it.
func (m *Manager) StreamLogs(ctx context.Context, id string, tail int, timestamps bool, send func(string) bool) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	tty := false
	if j, e := c.ContainerInspect(ctx, id); e == nil && j.Config != nil {
		tty = j.Config.Tty
	}
	r, err := c.ContainerLogs(ctx, id, container.LogsOptions{ShowStdout: true, ShowStderr: true, Follow: true, Tail: fmt.Sprint(common.Clamp(tail, 1, 2000)), Timestamps: timestamps})
	if err != nil {
		return err
	}
	defer r.Close()
	w := &logLineWriter{send: send}
	if tty {
		_, err = io.Copy(w, r)
	} else {
		_, err = stdcopy.StdCopy(w, w, r)
	}
	w.flush()
	if errors.Is(err, errStopLogs) {
		return nil
	}
	return err
}

var errStopLogs = errors.New("log stream stopped by consumer")

// logLineWriter turns an arbitrary byte stream into redacted, newline-delimited lines.
// StdCopy writes stdout/stderr sequentially, so a shared buffer needs no lock.
type logLineWriter struct {
	send func(string) bool
	buf  []byte
}

func (w *logLineWriter) Write(p []byte) (int, error) {
	w.buf = append(w.buf, p...)
	for {
		i := bytes.IndexByte(w.buf, '\n')
		if i < 0 {
			break
		}
		line := common.Redact(strings.TrimSuffix(string(w.buf[:i]), "\r"))
		w.buf = w.buf[i+1:]
		if !w.send(line) {
			return len(p), errStopLogs
		}
	}
	if len(w.buf) > 64*1024 {
		line := common.Redact(string(w.buf))
		w.buf = w.buf[:0]
		if !w.send(line) {
			return len(p), errStopLogs
		}
	}
	return len(p), nil
}

func (w *logLineWriter) flush() {
	if len(w.buf) > 0 {
		w.send(common.Redact(string(w.buf)))
		w.buf = nil
	}
}

func decodeLogLines(b []byte, max int) []string {
	// [stream, 0,0,0, size(4) big-endian] + payload. A malformed frame falls
	// back to plain lines so a TTY stream still produces readable output.
	out := []string{}
	i := 0
	for i+8 <= len(b) && len(out) < max {
		n := int(b[i+4])<<24 | int(b[i+5])<<16 | int(b[i+6])<<8 | int(b[i+7])
		if n < 0 || i+8+n > len(b) {
			break
		}
		out = appendLines(out, string(b[i+8:i+8+n]), max)
		i += 8 + n
	}
	if len(out) == 0 && len(b) > 0 {
		return plainLogLines(b, max)
	}
	return out
}

func plainLogLines(b []byte, max int) []string { return appendLines([]string{}, string(b), max) }

func appendLines(dst []string, payload string, max int) []string {
	for _, line := range strings.Split(strings.TrimRight(payload, "\n"), "\n") {
		if len(dst) >= max {
			break
		}
		dst = append(dst, common.Redact(line))
	}
	return dst
}

// ---- stats ----

func (m *Manager) ContainerStats(ctx context.Context, id string) (StatsView, error) {
	c, err := m.raw()
	if err != nil {
		return StatsView{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	resp, err := c.ContainerStats(ctx, id, false)
	if err != nil {
		return StatsView{}, err
	}
	defer resp.Body.Close()
	var s container.StatsResponse
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&s); err != nil {
		return StatsView{}, err
	}
	v := StatsView{Available: true}
	cpuDelta := float64(s.CPUStats.CPUUsage.TotalUsage) - float64(s.PreCPUStats.CPUUsage.TotalUsage)
	sysDelta := float64(s.CPUStats.SystemUsage) - float64(s.PreCPUStats.SystemUsage)
	if sysDelta > 0 && cpuDelta >= 0 && s.PreCPUStats.SystemUsage > 0 {
		pct := (cpuDelta / sysDelta) * 100
		if s.CPUStats.OnlineCPUs > 0 {
			pct *= float64(s.CPUStats.OnlineCPUs)
		}
		v.CPUPercent = &pct
	}
	if s.MemoryStats.Usage > 0 {
		mem := s.MemoryStats.Usage
		v.MemBytes = &mem
	}
	if s.MemoryStats.Limit > 0 {
		limit := s.MemoryStats.Limit
		v.MemLimit = &limit
	}
	for _, n := range s.Networks {
		v.NetRX += n.RxBytes
		v.NetTX += n.TxBytes
	}
	for _, e := range s.BlkioStats.IoServiceBytesRecursive {
		switch strings.ToLower(e.Op) {
		case "read":
			v.IORead += e.Value
		case "write":
			v.IOWrite += e.Value
		}
	}
	return v, nil
}

// AggregateStats sums running containers; explicitly NOT a host-wide usage figure.
func (m *Manager) AggregateStats(ctx context.Context) StatsView {
	rows, err := m.ListContainers(ctx)
	agg := StatsView{Available: err == nil}
	if err != nil {
		return agg
	}
	var cpu float64
	var mem, limit uint64
	cpuKnown, memKnown, limitKnown := true, true, true
	var mu sync.Mutex
	var wg sync.WaitGroup
	workers := make(chan struct{}, 8)
	for _, r := range rows {
		if r.State != "running" {
			continue
		}
		select {
		case workers <- struct{}{}:
		case <-ctx.Done():
			return StatsView{}
		}
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			defer func() { <-workers }()
			s, err := m.ContainerStats(ctx, id)
			mu.Lock()
			defer mu.Unlock()
			if err != nil || !s.Available {
				agg.Available = false
				return
			}
			if s.CPUPercent != nil {
				cpu += *s.CPUPercent
			} else {
				cpuKnown = false
			}
			if s.MemBytes != nil {
				mem += *s.MemBytes
			} else {
				memKnown = false
			}
			if s.MemLimit != nil {
				limit += *s.MemLimit
			} else {
				limitKnown = false
			}
			agg.NetRX += s.NetRX
			agg.NetTX += s.NetTX
			agg.IORead += s.IORead
			agg.IOWrite += s.IOWrite
		}(r.ID)
	}
	wg.Wait()
	if !agg.Available {
		return StatsView{}
	}
	if cpuKnown {
		agg.CPUPercent = &cpu
	}
	if memKnown {
		agg.MemBytes = &mem
	}
	if limitKnown && limit > 0 {
		agg.MemLimit = &limit
	}
	return agg
}

// ---- images ----

func (m *Manager) ListImages(ctx context.Context) ([]ImageRow, error) {
	images, _, err := m.imageInventory(ctx)
	return images, err
}

// Return the same container snapshot used to compute usage and names.
func (m *Manager) imageInventory(ctx context.Context) ([]ImageRow, []ContainerRow, error) {
	c, err := m.raw()
	if err != nil {
		return nil, nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	list, err := c.ImageList(ctx, image.ListOptions{All: true})
	if err != nil {
		return nil, nil, err
	}
	// Some Engine versions return Containers=-1; actual container ImageID is authoritative.
	containers, err := m.ListContainers(ctx)
	if err != nil {
		return nil, nil, fmt.Errorf("读取镜像关联容器失败：%w", err)
	}
	usage := make(map[string][]string)
	for _, ctr := range containers {
		usage[ctr.ImageID] = append(usage[ctr.ImageID], ctr.Name)
	}
	out := make([]ImageRow, 0, len(list))
	for _, x := range list {
		dangling := len(x.RepoTags) == 0 || (len(x.RepoTags) == 1 && (x.RepoTags[0] == "" || x.RepoTags[0] == "<none>:<none>"))
		names := usage[x.ID]
		sort.Strings(names)
		out = append(out, ImageRow{ID: x.ID, ShortID: common.ShortID(x.ID), RepoTags: x.RepoTags, Size: x.Size, Created: x.Created, Dangling: dangling, Used: len(names) > 0, Containers: int64(len(names)), ContainerNames: names})
	}
	return out, containers, nil
}

func (m *Manager) ImageDetail(ctx context.Context, id string) (ImageRow, []ContainerRow, error) {
	imgs, containers, err := m.imageInventory(ctx)
	if err != nil {
		return ImageRow{}, nil, err
	}
	var found *ImageRow
	for i := range imgs {
		if imgs[i].ID == id || common.ShortID(imgs[i].ID) == id || containsTag(imgs[i].RepoTags, id) {
			found = &imgs[i]
			break
		}
	}
	if found == nil {
		return ImageRow{}, nil, errors.New("镜像不存在")
	}
	related := []ContainerRow{}
	for _, c := range containers {
		if c.ImageID == found.ID {
			related = append(related, c)
		}
	}
	return *found, related, nil
}

func containsTag(tags []string, s string) bool {
	for _, t := range tags {
		if t == s {
			return true
		}
	}
	return false
}

func (m *Manager) PullImage(ctx context.Context, ref string, emit func(string)) error {
	if strings.TrimSpace(ref) == "" || strings.ContainsAny(ref, "\r\n") {
		return errors.New("镜像引用不合法")
	}
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	r, err := c.ImagePull(ctx, ref, image.PullOptions{})
	if err != nil {
		return err
	}
	defer r.Close()
	dec := json.NewDecoder(io.LimitReader(r, 8<<20))
	last := ""
	for {
		var ev struct {
			Status   string `json:"status"`
			ID       string `json:"id"`
			Progress string `json:"progress"`
			Error    string `json:"error"`
		}
		if err := dec.Decode(&ev); err != nil {
			if err == io.EOF {
				break
			}
			return err
		}
		if ev.Error != "" {
			return errors.New(common.Redact(ev.Error))
		}
		line := strings.TrimSpace(ev.Status + " " + ev.ID + " " + ev.Progress)
		if line != "" && line != last {
			emit(line)
			last = line
		}
	}
	return nil
}

// RemoveImage 删除镜像。ref 可以是完整标签或镜像 ID：
// 标签命中时只移除该标签（同一镜像对象被多个仓库引用时仍保留其它标签）；
// ID 命中时删除整个镜像对象，按用户意图强制移除全部标签。
func (m *Manager) RemoveImage(ctx context.Context, ref string, force bool, expectedImageID ...string) ([]string, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	imgs, err := m.ListImages(ctx)
	if err != nil {
		return nil, fmt.Errorf("读取镜像清单失败：%w", err)
	}
	ref = strings.TrimSpace(ref)
	for i := range imgs {
		for _, tag := range imgs[i].RepoTags {
			if tag != ref {
				continue
			}
			if len(expectedImageID) > 0 && expectedImageID[0] != "" && imgs[i].ID != expectedImageID[0] {
				return nil, errors.New("镜像标签已指向其他镜像，请刷新列表后重试")
			}
			if imgs[i].Used && len(imgs[i].RepoTags) == 1 {
				return nil, errors.New("该标签是正在使用镜像的最后一个标签；请保留它，或先切换相关容器")
			}
			res, rmErr := c.ImageRemove(ctx, tag, image.RemoveOptions{Force: force, PruneChildren: true})
			if rmErr != nil {
				return nil, rmErr
			}
			return describeRemoval(res), nil
		}
	}
	var target *ImageRow
	for i := range imgs {
		if imgs[i].ID == ref || common.ShortID(imgs[i].ID) == ref {
			target = &imgs[i]
			break
		}
	}
	if target == nil {
		return nil, errors.New("镜像不存在")
	}
	if len(expectedImageID) > 0 && expectedImageID[0] != "" && target.ID != expectedImageID[0] {
		return nil, errors.New("镜像已变化，请刷新列表后重试")
	}
	// 仍被容器引用时 Docker 只会返回英文 conflict 文案，且 force 也删不掉；
	// 这里直接拒绝并点名容器，避免把服务自身的镜像删成半截状态。
	if target.Used {
		names := target.ContainerNames
		if len(names) == 0 {
			return nil, errors.New("镜像仍被容器引用，请先删除相关容器再删除镜像")
		}
		return nil, fmt.Errorf("镜像仍被容器引用（%s）；请先删除这些容器再删除镜像", strings.Join(names, "、"))
	}
	// 同一镜像对象可能被多个仓库标签引用（例如官方源与镜像站各一条），
	// 不强制只会得到 "image is referenced in multiple repositories"，所以按用户意图强制删掉全部标签。
	res, err := c.ImageRemove(ctx, target.ID, image.RemoveOptions{Force: true, PruneChildren: true})
	if err != nil {
		return nil, err
	}
	return describeRemoval(res), nil
}

func describeRemoval(res []image.DeleteResponse) []string {
	out := []string{}
	for _, d := range res {
		if d.Untagged != "" {
			out = append(out, "删除标签 "+d.Untagged)
		}
		if d.Deleted != "" {
			out = append(out, "删除镜像对象 "+common.ShortID(d.Deleted))
		}
	}
	return out
}

// ---- volumes ----

// volumeUsage maps each named volume to the containers (including stopped ones)
// that mount it, using the real Mounts from ContainerList(All).
func (m *Manager) volumeUsage(ctx context.Context) (map[string][]string, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	list, err := c.ContainerList(ctx, container.ListOptions{All: true})
	if err != nil {
		return nil, err
	}
	byName := map[string][]string{}
	for _, x := range list {
		name := ""
		if len(x.Names) > 0 {
			name = strings.TrimPrefix(x.Names[0], "/")
		}
		for _, mp := range x.Mounts {
			if mp.Type == mount.TypeVolume && mp.Name != "" {
				byName[mp.Name] = append(byName[mp.Name], name)
			}
		}
	}
	return byName, nil
}

func (m *Manager) ListVolumes(ctx context.Context) ([]VolumeRow, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	vr, err := c.VolumeList(ctx, volume.ListOptions{})
	if err != nil {
		return nil, err
	}
	usage, err := m.volumeUsage(ctx)
	if err != nil {
		return nil, fmt.Errorf("读取卷关联容器失败：%w", err)
	}
	rows := make([]VolumeRow, 0, len(vr.Volumes))
	for _, v := range vr.Volumes {
		if v == nil {
			continue
		}
		row := VolumeRow{Name: v.Name, Driver: v.Driver, Mountpoint: v.Mountpoint, Created: v.CreatedAt, Labels: v.Labels, UsedBy: []string{}, SizeUnknown: true}
		if v.UsageData != nil {
			row.RefCount = v.UsageData.RefCount
			if v.UsageData.Size >= 0 {
				s := v.UsageData.Size
				row.Size = &s
				row.SizeUnknown = false
			}
		}
		if names := usage[v.Name]; len(names) > 0 {
			row.UsedBy = names
			if row.RefCount < int64(len(names)) {
				row.RefCount = int64(len(names))
			}
		}
		rows = append(rows, row)
	}
	return rows, nil
}

func (m *Manager) VolumeDetail(ctx context.Context, name string) (VolumeRow, []ContainerRow, error) {
	rows, err := m.ListVolumes(ctx)
	if err != nil {
		return VolumeRow{}, nil, err
	}
	var found *VolumeRow
	for i := range rows {
		if rows[i].Name == name {
			found = &rows[i]
			break
		}
	}
	if found == nil {
		return VolumeRow{}, nil, errors.New("数据卷不存在")
	}
	containers, err := m.ListContainers(ctx)
	if err != nil {
		return VolumeRow{}, nil, fmt.Errorf("读取关联容器详情失败：%w", err)
	}
	byName := map[string]ContainerRow{}
	for _, c := range containers {
		byName[c.Name] = c
	}
	related := []ContainerRow{}
	for _, n := range found.UsedBy {
		if c, ok := byName[n]; ok {
			related = append(related, c)
		}
	}
	return *found, related, nil
}

func (m *Manager) CreateVolume(ctx context.Context, name, driver string, labels map[string]string) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = c.VolumeCreate(ctx, volume.CreateOptions{Name: name, Driver: driver, Labels: labels})
	return err
}

func (m *Manager) RemoveVolume(ctx context.Context, name string, force bool) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	if _, err := c.VolumeInspect(ctx, name); err != nil {
		return fmt.Errorf("数据卷不存在或无法检查：%w", err)
	}
	usage, err := m.volumeUsage(ctx)
	if err != nil {
		return fmt.Errorf("删除前读取卷关联失败：%w", err)
	}
	used := usage[name]
	if len(used) > 0 && !force {
		return fmt.Errorf("数据卷仍被 %d 个容器引用（含已停止容器），已拒绝删除：%s", len(used), strings.Join(used, ", "))
	}
	return c.VolumeRemove(ctx, name, force)
}

// ---- ports ----

func (m *Manager) Ports(ctx context.Context) ([]PortRow, error) {
	rows, err := m.ListContainers(ctx)
	if err != nil {
		return nil, err
	}
	out := []PortRow{}
	for _, r := range rows {
		out = append(out, r.Ports...)
	}
	// Potential conflict hint from known Docker mappings, not an OS socket scan.
	type key struct {
		ip    string
		port  uint16
		proto string
	}
	seen := map[key][]string{}
	for _, p := range out {
		if p.HostPort == 0 || p.Kind == "exposed" {
			continue
		}
		k := key{p.HostIP, p.HostPort, p.Protocol}
		seen[k] = append(seen[k], p.ContainerName)
	}
	for i := range out {
		p := &out[i]
		if p.HostPort == 0 || p.Kind == "exposed" {
			continue
		}
		names := seen[key{p.HostIP, p.HostPort, p.Protocol}]
		if len(names) > 1 {
			others := []string{}
			for _, n := range names {
				if n != p.ContainerName {
					others = append(others, n)
				}
			}
			if len(others) > 0 {
				p.Conflict, p.ConflictWith = true, strings.Join(others, ", ")
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].HostPort < out[j].HostPort })
	return out, nil
}

// ---- disk usage (expensive; the API layer caches it) ----

func (m *Manager) Disk(ctx context.Context) (DiskView, error) {
	c, err := m.raw()
	if err != nil {
		return DiskView{Note: diskNote, Error: err.Error()}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 90*time.Second)
	defer cancel()
	du, err := c.DiskUsage(ctx, types.DiskUsageOptions{})
	if err != nil {
		return DiskView{Note: diskNote, Error: redactErr(err)}, err
	}
	v := DiskView{Available: true, ImagesBytes: du.LayersSize, Note: diskNote}
	for _, x := range du.Containers {
		if x != nil {
			v.ContainersBytes += x.SizeRw
		}
	}
	for _, x := range du.Volumes {
		if x != nil && x.UsageData != nil && x.UsageData.Size > 0 {
			v.VolumesBytes += x.UsageData.Size
		}
	}
	for _, x := range du.BuildCache {
		if x != nil {
			v.BuildCacheBytes += x.Size
		}
	}
	// 可回收空间是估算（悬空镜像），共享镜像层不可简单相加
	for _, x := range du.Images {
		if x != nil && (len(x.RepoTags) == 0 || (len(x.RepoTags) == 1 && x.RepoTags[0] == "<none>:<none>")) {
			v.ReclaimableBytes += x.Size
		}
	}
	return v, nil
}

const diskNote = "Docker 存储占用（非宿主机整个磁盘）；可回收为估算值，共享镜像层不可简单相加"
