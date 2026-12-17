package docker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"

	"dockerman/internal/common"

	"github.com/distribution/reference"
	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/api/types/network"
	"github.com/docker/docker/api/types/registry"
	"github.com/docker/docker/client"
	"github.com/docker/docker/errdefs"
)

const (
	selfUpdateHelperName    = "dockerman-self-update"
	selfUpdateHelperLabel   = "io.dockerman.self-update"
	selfUpdateTargetLabel   = "io.dockerman.self-update.target"
	selfUpdatePreviousLabel = "io.dockerman.self-update.previous"
	selfUpdateBinary        = "/usr/local/bin/dockerman"
	selfUpdateSocketPath    = "/var/run/docker.sock"
	selfUpdateHealthTimeout = 120 * time.Second
)

var selfUpdateContainerID = regexp.MustCompile(`^[a-f0-9]{12,64}$`)

type SelfUpdateStatus struct {
	Available      bool   `json:"available"`
	CurrentImage   string `json:"current_image"`
	ContainerName  string `json:"container_name"`
	Reason         string `json:"reason"`
	CurrentImageID string `json:"current_image_id,omitempty"`
	ContainerID    string `json:"container_id,omitempty"`
}

type SelfUpdateCheck struct {
	Image           string `json:"image"`
	ContainerID     string `json:"container_id"`
	CurrentImageID  string `json:"current_image_id"`
	RemoteImageID   string `json:"remote_image_id"`
	UpdateAvailable bool   `json:"update_available"`
	CheckedAt       int64  `json:"checked_at"`
	PullRef         string `json:"-"`
}

func (m *Manager) selfUpdateID() string {
	if id := os.Getenv("DOCKERMAN_SELF_ID"); id != "" {
		if len(id) != 64 {
			return ""
		}
		return id
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.selfID
}

func (m *Manager) SelfUpdateInfo(ctx context.Context) SelfUpdateStatus {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	status := SelfUpdateStatus{}
	c, err := m.raw()
	if err != nil {
		status.Reason = err.Error()
		return status
	}
	old, _, err := inspectSelfUpdateTarget(ctx, c, m.selfUpdateID())
	if old.Config != nil {
		status.CurrentImage = old.Config.Image
	}
	if old.ContainerJSONBase != nil {
		status.ContainerName = strings.TrimPrefix(old.Name, "/")
		status.CurrentImageID = old.Image
		status.ContainerID = old.ID
	}
	if err != nil {
		status.Reason = redactSelfUpdate(err.Error(), selfUpdateSecrets(old))
		return status
	}
	helper, err := c.ContainerInspect(ctx, selfUpdateHelperName)
	if err != nil && !errdefs.IsNotFound(err) {
		status.Reason = redactSelfUpdate("检查更新 helper 状态失败："+err.Error(), selfUpdateSecrets(old))
		return status
	}
	if err == nil {
		if !ownedSelfUpdateHelper(helper) || helper.State == nil {
			status.Reason = "同名更新 helper 身份或状态未确认"
		} else if target := helper.Config.Labels[selfUpdateTargetLabel]; target != old.ID && target != old.Config.Labels[selfUpdatePreviousLabel] && !selfUpdateTargetGone(ctx, c, target) {
			status.Reason = "同名 helper 属于其他目标容器"
		} else if helper.State.Running || helper.State.Restarting || (helper.State.Status != "exited" && helper.State.Status != "dead") {
			status.Reason = "更新 helper 尚未结束；请等待其退出后核验新容器"
		}
		if status.Reason != "" {
			return status
		}
	}
	status.Available = true
	return status
}

func (m *Manager) CheckSelfUpdate(ctx context.Context, ref, registryUsername, registryPassword string, settings RegistrySettings) (checked SelfUpdateCheck, err error) {
	secrets := []string{registryUsername, registryPassword}
	defer func() {
		if err != nil {
			err = errors.New(redactRegistryMessage(redactSelfUpdate(err.Error(), secrets)))
		}
	}()
	if _, err := selfUpdateImage(ref); err != nil {
		return SelfUpdateCheck{}, err
	}
	target, err := normalizeImageReference(ref)
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	if (registryUsername == "") != (registryPassword == "") {
		return SelfUpdateCheck{}, errors.New("镜像仓库用户名和密码须同时填写")
	}
	c, err := m.raw()
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, 2*registryTimeout)
	defer cancel()
	old, _, err := inspectSelfUpdateTarget(ctx, c, m.selfUpdateID())
	secrets = append(secrets, selfUpdateSecrets(old)...)
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	if !validSHA256(old.Image) {
		return SelfUpdateCheck{}, errors.New("自身容器的实际镜像 ID 未确认")
	}
	info, err := c.Info(ctx)
	if err != nil {
		return SelfUpdateCheck{}, fmt.Errorf("检查 Docker 平台失败：%w", err)
	}
	platform, err := engineRegistryPlatform(info.OSType, info.Architecture)
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	registry, err := newRegistryClient(settings)
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	defer registry.transport.CloseIdleConnections()
	identity, route, err := registry.resolveSelfUpdate(ctx, target, settings, platform, registryUsername, registryPassword)
	if err != nil {
		return SelfUpdateCheck{}, err
	}
	var daemonMirrors []string
	if info.RegistryConfig != nil {
		daemonMirrors = info.RegistryConfig.Mirrors
	}
	route = daemonPullRoute(target, route, daemonMirrors)
	return SelfUpdateCheck{
		Image: target.ref, ContainerID: old.ID, CurrentImageID: old.Image, RemoteImageID: identity.imageID,
		UpdateAvailable: old.Image != identity.imageID, CheckedAt: time.Now().Unix(), PullRef: route.pullRef(),
	}, nil
}

// StartSelfUpdate only pulls and launches; the independent helper owns downtime and rollback.
func (m *Manager) StartSelfUpdate(ctx context.Context, ref, registryUsername, registryPassword string, checked *SelfUpdateCheck, emit func(string)) (err error) {
	secrets := []string{registryUsername, registryPassword}
	defer func() {
		if err != nil {
			err = errors.New(redactSelfUpdate(err.Error(), secrets))
		}
	}()
	send := func(line string) {
		if emit != nil {
			emit(redactSelfUpdate(line, secrets))
		}
	}
	named, err := selfUpdateImage(ref)
	if err != nil {
		return err
	}
	if (registryUsername == "") != (registryPassword == "") {
		return errors.New("镜像仓库用户名和密码须同时填写")
	}
	c, err := m.raw()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
	defer cancel()
	old, socketSource, err := inspectSelfUpdateTarget(ctx, c, m.selfUpdateID())
	secrets = append(secrets, selfUpdateSecrets(old)...)
	if err != nil {
		return err
	}
	pull, parseErr := normalizeImageReference(ref)
	if parseErr != nil {
		return errors.New("更新镜像引用无效；旧服务保持运行")
	}
	if checked != nil {
		if checked.PullRef != ref || !checked.UpdateAvailable || checked.ContainerID != old.ID ||
			checked.CurrentImageID != old.Image || !validSHA256(old.Image) ||
			!validSHA256(checked.RemoteImageID) || checked.RemoteImageID == old.Image {
			return errors.New("更新检查结果已变化或没有新镜像；请重新检查更新，旧服务保持运行")
		}
	}
	if err := clearFinishedSelfUpdateHelper(ctx, c, old); err != nil {
		return err
	}

	auth := ""
	if registryUsername != "" {
		auth, err = registry.EncodeAuthConfig(registry.AuthConfig{
			Username: registryUsername, Password: registryPassword, ServerAddress: reference.Domain(named),
		})
		if err != nil {
			return err
		}
		secrets = append(secrets, auth)
	}
	pullRef := ref
	if checked != nil && checked.PullRef != "" {
		pullRef = checked.PullRef
	}
	backupRef := ""
	if !pull.pinned && old.Config != nil {
		if currentRef, currentErr := normalizeImageReference(old.Config.Image); currentErr == nil && currentRef.ref == pullRef {
			backupRef = temporaryLocalImageRoute(registryRoutes(pull, RegistrySettings{})[0]).pullRef()
			if err := c.ImageTag(ctx, old.Image, backupRef); err != nil {
				return fmt.Errorf("backup local self-update tag: %s", redactDaemonMessage(err.Error()))
			}
		}
	}
	pullCommitted := false
	defer func() {
		if backupRef == "" {
			return
		}
		if !pullCommitted {
			if restoreErr := c.ImageTag(ctx, old.Image, ref); restoreErr != nil {
				err = fmt.Errorf("%w; restore current self-update tag failed; backup retained at %q: %s", err, backupRef, redactDaemonMessage(restoreErr.Error()))
				return
			}
		}
		removeTemporaryImageTag(ctx, c, backupRef)
	}()
	send(fmt.Sprintf("Docker Engine API ImagePull ref=%q platform=<daemon-default> context-cap=20m registry-auth=%t", pullRef, auth != ""))
	r, err := c.ImagePull(ctx, pullRef, image.PullOptions{RegistryAuth: auth})
	if err != nil {
		return fmt.Errorf("Docker Engine API ImagePull ref=%q platform=<daemon-default> context-cap=20m: %s", pullRef, redactDaemonMessage(err.Error()))
	}
	defer r.Close()
	limited := &io.LimitedReader{R: r, N: 32 << 20}
	dec := json.NewDecoder(limited)
	for {
		var ev struct {
			Status string `json:"status"`
			Error  string `json:"error"`
			Detail struct {
				Message string `json:"message"`
			} `json:"errorDetail"`
		}
		if err := dec.Decode(&ev); err != nil {
			if limited.N == 0 {
				return fmt.Errorf("Docker Engine pull stream ref=%q exceeded 32 MiB progress limit; old service remains running", pullRef)
			}
			if err == io.EOF {
				break
			}
			return fmt.Errorf("Docker Engine pull stream ref=%q: %s", pullRef, redactDaemonMessage(err.Error()))
		}
		if ev.Error != "" || ev.Detail.Message != "" {
			return fmt.Errorf("Docker Engine pull stream ref=%q: %s", pullRef, redactDaemonMessage(ev.Error+" "+ev.Detail.Message))
		}
		if ev.Status != "" {
			send(ev.Status)
		}
	}
	img, _, err := c.ImageInspectWithRaw(ctx, pullRef)
	if err != nil {
		return fmt.Errorf("检查已拉取镜像失败：%w", err)
	}
	if err := checkSelfUpdateImage(img); err != nil {
		return err
	}
	if checked != nil && (img.ID != checked.RemoteImageID || img.ID == old.Image) {
		return errors.New("已拉取镜像与更新检查结果不同；请重新检查更新，旧服务保持运行")
	}
	// 拉取用的是不可变摘要（可能还落在镜像站域名上），Docker 只写 RepoDigest 不写 RepoTag，
	// 运行中的镜像会永远没有标签，在镜像页显示成一条"无标签/悬空"记录。
	// 标签交给 helper 补：helper 运行的是新镜像里的代码，标签逻辑永远与即将运行的版本一致。
	tagTarget := ""
	if checked != nil && checked.Image != "" {
		if tagRef, tagParseErr := normalizeImageReference(checked.Image); tagParseErr == nil && !tagRef.pinned {
			tagTarget = tagRef.ref
		}
	}
	// Another request can finish pulling while this one is in flight; Docker's unique name is the lock.
	if err := clearFinishedSelfUpdateHelper(ctx, c, old); err != nil {
		return err
	}
	applyArgs := []string{"--self-update", "apply", old.ID, img.ID}
	if tagTarget != "" {
		applyArgs = append(applyArgs, tagTarget)
	}
	helper, err := c.ContainerCreate(ctx, &container.Config{
		Image: img.ID, User: "0", Entrypoint: []string{selfUpdateBinary},
		Cmd:         applyArgs,
		Env:         []string{"DOCKER_HOST=unix://" + selfUpdateSocketPath},
		Labels:      map[string]string{selfUpdateHelperLabel: "helper", selfUpdateTargetLabel: old.ID},
		Healthcheck: &container.HealthConfig{Test: []string{"NONE"}},
	}, &container.HostConfig{
		NetworkMode: "none", RestartPolicy: container.RestartPolicy{Name: container.RestartPolicyDisabled},
		Mounts: []mount.Mount{
			{Type: mount.TypeBind, Source: socketSource, Target: selfUpdateSocketPath},
			{Type: mount.TypeTmpfs, Target: "/data"}, // Avoid the image's implicit anonymous /data volume.
		},
	}, nil, nil, selfUpdateHelperName)
	if err != nil {
		return fmt.Errorf("启动更新 helper 失败（可能已有更新运行）：%w", err)
	}
	if helper.ID == "" {
		return errors.New("Docker 未返回更新 helper ID；旧服务保持运行")
	}
	if err := c.ContainerStart(ctx, helper.ID, container.StartOptions{}); err != nil {
		// A lost start response may already have launched the helper: never kill a running updater.
		check, done := context.WithTimeout(context.Background(), 10*time.Second)
		defer done()
		j, inspectErr := c.ContainerInspect(check, helper.ID)
		if inspectErr == nil && j.ContainerJSONBase != nil && j.State != nil && j.State.Running {
			// The helper is definitely running, so its image now owns the update.
			pullCommitted = true
			send("更新 helper 已确认启动")
			return nil
		}
		if inspectErr == nil && j.ContainerJSONBase != nil && j.State != nil && j.State.Status == "created" {
			_ = c.ContainerRemove(check, helper.ID, container.RemoveOptions{RemoveVolumes: false})
		}
		return fmt.Errorf("更新 helper 启动状态未确认，请查看其日志：%w", err)
	}
	// The helper start response was confirmed. Before this point a failure must
	// restore the mutable tag to the old image kept by backupRef.
	pullCommitted = true
	send("独立更新 helper 已启动；健康检查最长 120 秒，失败自动回滚。进度见 dockerman-self-update 容器日志")
	return nil
}

// RunSelfUpdate is called before normal application startup, including from a bootstrap Compose service.
// CLI: dockerman --self-update apply TARGET_FULL_ID IMAGE_REF [TAG_REF].
func RunSelfUpdate(args []string) error {
	if (len(args) != 3 && len(args) != 4) || args[0] != "apply" || len(args[1]) != 64 || !selfUpdateContainerID.MatchString(args[1]) {
		return errors.New("用法：dockerman --self-update apply TARGET_FULL_ID IMAGE_REF [TAG_REF]")
	}
	if !validSHA256(args[2]) {
		if _, err := selfUpdateImage(args[2]); err != nil {
			return err
		}
	}
	tag := ""
	if len(args) == 4 {
		tagRef, tagErr := normalizeImageReference(args[3])
		if tagErr != nil || tagRef.pinned || tagRef.ref == "" {
			return errors.New("自更新标签须为可移动的标签引用")
		}
		tag = tagRef.ref
	}
	c, err := client.NewClientWithOpts(client.FromEnv, client.WithAPIVersionNegotiation())
	if err != nil {
		return fmt.Errorf("创建更新 Docker 客户端失败：%w", err)
	}
	defer c.Close()
	hostname, err := os.Hostname()
	if err != nil {
		return fmt.Errorf("识别更新 helper 失败：%w", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 180*time.Second)
	defer cancel()
	return runSelfUpdate(ctx, c, args[1], args[2], tag, hostname, func(line string) { log.Print(line) })
}

func selfUpdateImage(ref string) (reference.Named, error) {
	if ref == "" || strings.TrimSpace(ref) != ref || strings.ContainsAny(ref, "\r\n\t ") {
		return nil, errors.New("自更新镜像引用格式有误")
	}
	named, err := reference.ParseNormalizedNamed(ref)
	if err != nil || named == nil || path.Base(reference.Path(named)) != "dockerman" {
		return nil, errors.New("自更新仅支持仓库名为 dockerman 的镜像")
	}
	return named, nil
}

func checkSelfUpdateImage(img types.ImageInspect) error {
	if !strings.HasPrefix(img.ID, "sha256:") || len(img.ID) != 71 || !selfUpdateContainerID.MatchString(img.ID[7:]) || img.Os != "linux" || img.Config == nil || len(img.Config.Entrypoint) != 1 || img.Config.Entrypoint[0] != selfUpdateBinary {
		return errors.New("新镜像须为 Linux DockerMan 镜像且包含固定 dockerman 入口")
	}
	return nil
}

func selfUpdateUnixSocket(host string) (string, error) {
	u, err := url.Parse(host)
	if err != nil || u.Scheme != "unix" || u.Host != "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || !path.IsAbs(u.Path) {
		return "", errors.New("自更新目前支持 Linux 和本机 Unix Docker socket")
	}
	return path.Clean(u.Path), nil
}

func inspectSelfUpdateTarget(ctx context.Context, c *client.Client, id string) (types.ContainerJSON, string, error) {
	var old types.ContainerJSON
	if !selfUpdateContainerID.MatchString(id) {
		return old, "", errors.New("自身容器身份未确认；使用默认容器 hostname 或 DOCKERMAN_SELF_ID 完整 ID")
	}
	if _, err := selfUpdateUnixSocket(c.DaemonHost()); err != nil {
		return old, "", err
	}
	var err error
	old, err = c.ContainerInspect(ctx, id)
	if err != nil {
		return old, "", fmt.Errorf("读取自身容器失败：%w", err)
	}
	if old.ContainerJSONBase == nil || len(old.ID) != 64 || !selfUpdateContainerID.MatchString(old.ID) || !strings.HasPrefix(old.ID, id) || old.Config == nil || old.HostConfig == nil {
		return old, "", errors.New("Docker 返回的容器身份或配置不完整")
	}
	if _, err := selfUpdateImage(old.Config.Image); err != nil {
		return old, "", err
	}
	isDockerman := strings.TrimPrefix(old.Name, "/") == "dockerman" || old.Config.Labels[labelService] == "dockerman" ||
		(len(old.Config.Entrypoint) == 1 && old.Config.Entrypoint[0] == selfUpdateBinary)
	if !isDockerman || old.Name == "" || old.Config.Labels[selfUpdateHelperLabel] == "helper" {
		return old, "", errors.New("目标并非已确认的 DockerMan 主服务")
	}
	if old.Platform != "linux" {
		return old, "", errors.New("自更新目前支持 Linux 容器")
	}
	if old.State == nil || !old.State.Running || old.State.Paused || old.State.Restarting || old.State.Dead {
		return old, "", errors.New("自更新目标须是正常运行的 DockerMan 容器")
	}
	if old.HostConfig.AutoRemove || old.Config.Labels["com.docker.swarm.service.id"] != "" {
		return old, "", errors.New("自动删除容器或 Swarm 服务暂不支持可回滚自更新")
	}
	if old.HostConfig.NetworkMode.IsContainer() || old.HostConfig.IpcMode.IsContainer() || old.HostConfig.PidMode.IsContainer() || old.HostConfig.ContainerIDFile != "" {
		return old, "", errors.New("共享容器命名空间或 container ID 文件暂不支持自更新")
	}
	if old.Config.Healthcheck == nil || len(old.Config.Healthcheck.Test) == 0 || old.Config.Healthcheck.Test[0] == "NONE" {
		return old, "", errors.New("自更新需要启用容器 healthcheck 后再验证新服务")
	}
	socketHost := "unix://" + selfUpdateSocketPath
	dataDir := "/data"
	for _, env := range old.Config.Env {
		if value, ok := strings.CutPrefix(env, "DOCKER_HOST="); ok && value != "" {
			socketHost = value
		}
		if value, ok := strings.CutPrefix(env, "DOCKERMAN_DATA_DIR="); ok && value != "" {
			dataDir = path.Clean(value)
		}
	}
	socketPath, err := selfUpdateUnixSocket(socketHost)
	if err != nil {
		return old, "", err
	}
	socketSource, socketDestination := "", ""
	persistentData := false
	for _, mp := range old.Mounts {
		if mp.Type != mount.TypeBind && mp.Type != mount.TypeVolume && mp.Type != mount.TypeTmpfs {
			return old, "", errors.New("目标包含自更新暂未支持的挂载类型")
		}
		if mp.Type == mount.TypeVolume && mp.Name == "" {
			return old, "", errors.New("数据卷真实名称缺失，已保留旧服务")
		}
		if (mp.Type == mount.TypeBind || mp.Type == mount.TypeVolume) && (dataDir == mp.Destination || strings.HasPrefix(dataDir, strings.TrimSuffix(mp.Destination, "/")+"/")) {
			persistentData = true
		}
		if mp.Type == mount.TypeBind && path.IsAbs(mp.Source) && len(mp.Destination) > len(socketDestination) && (socketPath == mp.Destination || strings.HasPrefix(socketPath, strings.TrimSuffix(mp.Destination, "/")+"/")) {
			socketSource = path.Join(mp.Source, strings.TrimPrefix(socketPath, mp.Destination))
			socketDestination = mp.Destination
		}
	}
	if !persistentData {
		return old, "", errors.New("数据目录须使用持久 bind 或数据卷；旧服务保持运行")
	}
	if socketSource == "" {
		return old, "", errors.New("未找到真实 Docker socket bind，旧服务保持运行")
	}
	return old, socketSource, nil
}

func ownedSelfUpdateHelper(j types.ContainerJSON) bool {
	return j.ContainerJSONBase != nil && len(j.ID) == 64 && selfUpdateContainerID.MatchString(j.ID) && strings.TrimPrefix(j.Name, "/") == selfUpdateHelperName && j.Config != nil &&
		j.Config.Labels[selfUpdateHelperLabel] == "helper" && len(j.Config.Labels[selfUpdateTargetLabel]) == 64 &&
		selfUpdateContainerID.MatchString(j.Config.Labels[selfUpdateTargetLabel]) && len(j.Config.Entrypoint) == 1 && j.Config.Entrypoint[0] == selfUpdateBinary
}

// selfUpdateTargetGone reports whether the container a stale helper was created for no longer
// exists — e.g. the app container was recreated outside self-update (compose --force-recreate).
// Such a helper can never complete against a live target, so it must not block the panel forever.
func selfUpdateTargetGone(ctx context.Context, c *client.Client, target string) bool {
	if len(target) != 64 || !selfUpdateContainerID.MatchString(target) {
		return false
	}
	_, err := c.ContainerInspect(ctx, target)
	return errdefs.IsNotFound(err)
}

func clearFinishedSelfUpdateHelper(ctx context.Context, c *client.Client, old types.ContainerJSON) error {
	j, err := c.ContainerInspect(ctx, selfUpdateHelperName)
	if errdefs.IsNotFound(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("检查更新 helper 失败：%w", err)
	}
	if !ownedSelfUpdateHelper(j) || j.State == nil || j.State.Running || j.State.Restarting || (j.State.Status != "exited" && j.State.Status != "dead") {
		return errors.New("更新 helper 已运行或同名容器并非本服务 helper；请查看容器状态")
	}
	if target := j.Config.Labels[selfUpdateTargetLabel]; target != old.ID && target != old.Config.Labels[selfUpdatePreviousLabel] && !selfUpdateTargetGone(ctx, c, target) {
		return errors.New("同名 helper 属于其他目标容器，已保留该 helper")
	}
	return c.ContainerRemove(ctx, j.ID, container.RemoveOptions{RemoveVolumes: false})
}

func selfUpdateConfigs(old types.ContainerJSON, ref, imageID string, imageLabels map[string]string) (*container.Config, *container.HostConfig, *network.NetworkingConfig, error) {
	b, err := json.Marshal(old)
	if err != nil {
		return nil, nil, nil, err
	}
	var cloned types.ContainerJSON
	if err := json.Unmarshal(b, &cloned); err != nil {
		return nil, nil, nil, err
	}
	cfg, host := cloned.Config, cloned.HostConfig
	cfg.Image = ref
	if cfg.Hostname != "" && strings.HasPrefix(old.ID, cfg.Hostname) && selfUpdateContainerID.MatchString(cfg.Hostname) {
		cfg.Hostname = ""
	}
	for i := len(cfg.Env) - 1; i >= 0; i-- {
		if strings.HasPrefix(cfg.Env[i], "DOCKERMAN_SELF_ID=") {
			cfg.Env = append(cfg.Env[:i], cfg.Env[i+1:]...)
			cfg.Hostname = "" // An explicitly supplied old ID must not identify the replacement as the rollback container.
		}
	}
	if cfg.Labels == nil {
		cfg.Labels = map[string]string{}
	}
	for key := range cfg.Labels {
		if strings.HasPrefix(key, "org.opencontainers.image.") {
			delete(cfg.Labels, key)
		}
	}
	for key, value := range imageLabels {
		if strings.HasPrefix(key, "org.opencontainers.image.") {
			cfg.Labels[key] = value
		}
	}
	cfg.Labels[selfUpdatePreviousLabel] = old.ID
	if _, ok := cfg.Labels["com.docker.compose.image"]; ok {
		cfg.Labels["com.docker.compose.image"] = imageID
	}

	actual := map[string]types.MountPoint{}
	for _, mp := range old.Mounts {
		actual[mp.Destination] = mp
	}
	seen := map[string]bool{}
	for i, bind := range host.Binds {
		parts := strings.Split(bind, ":")
		target := parts[0]
		if len(parts) > 1 {
			target = parts[1]
		}
		seen[target] = true
		mp, exists := actual[target]
		if !exists || (mp.Type == mount.TypeVolume && mp.Name == "") {
			return nil, nil, nil, errors.New("bind 对应的真实挂载信息缺失")
		}
		if mp.Type == mount.TypeVolume {
			if len(parts) == 1 {
				parts = []string{mp.Name, target}
			} else {
				parts[0] = mp.Name
			}
			host.Binds[i] = strings.Join(parts, ":")
		}
	}
	for i := range host.Mounts {
		mp := &host.Mounts[i]
		seen[mp.Target] = true
		if mp.Type == mount.TypeVolume {
			actualMount := actual[mp.Target]
			if actualMount.Type != mount.TypeVolume || actualMount.Name == "" {
				return nil, nil, nil, errors.New("数据卷的真实挂载名称缺失")
			}
			mp.Source = actualMount.Name
		}
	}
	for target := range host.Tmpfs {
		seen[target] = true
	}
	for _, mp := range old.Mounts {
		if seen[mp.Destination] {
			continue
		}
		m := mount.Mount{Type: mp.Type, Source: mp.Source, Target: mp.Destination, ReadOnly: !mp.RW}
		if mp.Type == mount.TypeVolume {
			m.Source, m.VolumeOptions = mp.Name, &mount.VolumeOptions{NoCopy: true}
		}
		if mp.Type == mount.TypeBind {
			m.BindOptions = &mount.BindOptions{Propagation: mp.Propagation}
		}
		host.Mounts = append(host.Mounts, m)
	}
	if cloned.NetworkSettings != nil {
		for port, bindings := range host.PortBindings {
			for _, binding := range bindings {
				if binding.HostPort == "" || binding.HostPort == "0" {
					host.PortBindings[port] = cloned.NetworkSettings.Ports[port]
					break
				}
			}
		}
	}
	nets := &network.NetworkingConfig{EndpointsConfig: map[string]*network.EndpointSettings{}}
	if cloned.NetworkSettings != nil && !host.NetworkMode.IsHost() && !host.NetworkMode.IsNone() {
		for name, ep := range cloned.NetworkSettings.Networks {
			if ep == nil {
				return nil, nil, nil, errors.New("网络端点配置不完整")
			}
			nets.EndpointsConfig[name] = &network.EndpointSettings{
				IPAMConfig: ep.IPAMConfig, Aliases: ep.Aliases, Links: ep.Links, MacAddress: ep.MacAddress, DriverOpts: ep.DriverOpts,
			}
		}
	}
	return cfg, host, nets, nil
}

func runSelfUpdate(ctx context.Context, c *client.Client, targetID, ref, tag, helperID string, emit func(string)) (err error) {
	secrets := []string{}
	defer func() {
		if err != nil {
			err = errors.New(redactSelfUpdate(err.Error(), secrets))
		}
	}()
	send := func(line string) {
		if emit != nil {
			emit(redactSelfUpdate(line, secrets))
		}
	}
	if len(targetID) != 64 || !selfUpdateContainerID.MatchString(targetID) || !selfUpdateContainerID.MatchString(helperID) {
		return errors.New("更新目标和 helper 身份须使用真实容器 ID")
	}
	if !validSHA256(ref) {
		if _, err := selfUpdateImage(ref); err != nil {
			return err
		}
	}
	helper, err := c.ContainerInspect(ctx, helperID)
	if err != nil {
		return fmt.Errorf("检查 helper 身份失败：%w", err)
	}
	if !ownedSelfUpdateHelper(helper) || !strings.HasPrefix(helper.ID, helperID) || helper.ID == targetID || helper.Config.Labels[selfUpdateTargetLabel] != targetID || helper.State == nil || !helper.State.Running {
		return errors.New("helper 固定名称或目标标签不匹配，旧服务保持运行")
	}
	old, _, err := inspectSelfUpdateTarget(ctx, c, targetID)
	secrets = selfUpdateSecrets(old)
	if err != nil {
		return err
	}
	img, _, err := c.ImageInspectWithRaw(ctx, ref)
	if err != nil {
		return fmt.Errorf("新镜像尚未拉取：%w", err)
	}
	if err := checkSelfUpdateImage(img); err != nil {
		return err
	}
	if img.ID != helper.Image {
		return errors.New("目标镜像引用已变化或与运行 helper 不同，旧服务保持运行")
	}
	imageRef := ref
	if tag != "" {
		if tagErr := c.ImageTag(ctx, img.ID, tag); tagErr != nil {
			send("补回镜像标签失败：" + tagErr.Error())
		} else {
			send("已为镜像补回标签 " + tag)
			imageRef = tag
		}
	}
	cfg, host, nets, err := selfUpdateConfigs(old, imageRef, img.ID, img.Config.Labels)
	if err != nil {
		return fmt.Errorf("复制原容器配置失败：%w", err)
	}
	name := strings.TrimPrefix(old.Name, "/")
	newID := ""
	committed := false
	defer func() {
		if err != nil && !committed {
			send("更新失败，正在删除本次新容器并恢复原容器（保留全部数据卷）")
			if rollbackErr := rollbackSelfUpdate(c, old, newID, nets); rollbackErr != nil {
				err = errors.Join(err, fmt.Errorf("回滚尚有错误，请查看原容器和 helper 日志：%w", rollbackErr))
			} else {
				send("已回滚：已恢复原容器名称、网络、重启策略并重新启动")
			}
		}
	}()

	send("正在停止旧 DockerMan；旧容器保留为回滚副本")
	timeout := 20
	if err := c.ContainerStop(ctx, old.ID, container.StopOptions{Timeout: &timeout}); err != nil {
		return fmt.Errorf("停止原容器失败：%w", err)
	}
	if _, err := c.ContainerUpdate(ctx, old.ID, container.UpdateConfig{RestartPolicy: container.RestartPolicy{Name: container.RestartPolicyDisabled}}); err != nil {
		return fmt.Errorf("停用回滚副本自动重启失败：%w", err)
	}
	if err := c.ContainerRename(ctx, old.ID, name+"-rollback-"+old.ID[:12]); err != nil {
		return fmt.Errorf("保留原容器名称副本失败：%w", err)
	}
	for net := range nets.EndpointsConfig {
		if err := c.NetworkDisconnect(ctx, net, old.ID, false); err != nil {
			return fmt.Errorf("释放旧网络端点失败：%w", err)
		}
	}
	created, err := c.ContainerCreate(ctx, cfg, host, nets, nil, name)
	newID = created.ID
	if err != nil || newID == "" {
		if err == nil {
			err = errors.New("Docker 未返回新容器 ID")
		}
		return fmt.Errorf("创建新容器失败：%w", err)
	}
	fresh, err := c.ContainerInspect(ctx, newID)
	if err != nil || fresh.ContainerJSONBase == nil || fresh.ID != newID || newID == old.ID || fresh.Name != old.Name || fresh.Image != img.ID || fresh.Config == nil || fresh.Config.Labels[selfUpdatePreviousLabel] != old.ID {
		return errors.New("新容器身份或实际镜像核验失败，恢复旧容器")
	}
	if err := c.ContainerStart(ctx, newID, container.StartOptions{}); err != nil {
		return fmt.Errorf("启动新容器失败：%w", err)
	}
	send("新 DockerMan 已启动，等待 Docker healthcheck 健康确认（最长 120 秒）")
	if err := waitSelfUpdateHealthy(ctx, c, newID); err != nil {
		return err
	}
	// Health is the commit point. A failed backup removal must never remove the healthy replacement.
	committed = true
	if err := c.ContainerRemove(ctx, old.ID, container.RemoveOptions{RemoveVolumes: false}); err != nil {
		send("新容器已健康；旧回滚副本删除未完成，已禁用其自动重启并保留全部数据卷")
	} else {
		send("新容器已健康，旧容器已删除；所有持久挂载和数据卷均保留")
	}
	if old.Image != img.ID {
		removeReplacedImages(ctx, c, []string{old.Image}, send)
	}
	return nil
}

func waitSelfUpdateHealthy(ctx context.Context, c *client.Client, id string) error {
	ctx, cancel := context.WithTimeout(ctx, selfUpdateHealthTimeout)
	defer cancel()
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	for {
		j, err := c.ContainerInspect(ctx, id)
		if err != nil {
			return fmt.Errorf("读取新容器健康状态失败：%w", err)
		}
		if j.ContainerJSONBase == nil || j.State == nil || !j.State.Running || j.State.Restarting || j.State.Dead {
			return errors.New("新容器已退出或反复重启")
		}
		if j.State.Health == nil {
			return errors.New("新容器未提供 Docker healthcheck 状态")
		}
		switch j.State.Health.Status {
		case "healthy":
			return nil
		case "unhealthy":
			return errors.New("新容器 healthcheck 未通过")
		}
		select {
		case <-ctx.Done():
			return errors.New("等待新容器健康超时或操作已取消")
		case <-ticker.C:
		}
	}
}

func rollbackSelfUpdate(c *client.Client, old types.ContainerJSON, newID string, nets *network.NetworkingConfig) error {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	var errs []error
	name := strings.TrimPrefix(old.Name, "/")
	candidateID := newID
	if candidateID == "" {
		candidateID = name // A failed create response may still have created the replacement.
	}
	candidate, err := c.ContainerInspect(ctx, candidateID)
	if err != nil && !errdefs.IsNotFound(err) {
		errs = append(errs, err)
	} else if err == nil {
		if candidate.ContainerJSONBase == nil {
			errs = append(errs, errors.New("回滚候选容器身份信息缺失"))
		} else if candidate.ID != old.ID {
			if candidate.Config == nil || candidate.Config.Labels[selfUpdatePreviousLabel] != old.ID {
				errs = append(errs, errors.New("回滚候选并非本次更新容器，已保留该容器"))
			} else {
				if _, err := c.ContainerUpdate(ctx, candidate.ID, container.UpdateConfig{RestartPolicy: container.RestartPolicy{Name: container.RestartPolicyDisabled}}); err != nil && !errdefs.IsNotFound(err) {
					errs = append(errs, err)
				}
				if err := c.ContainerRemove(ctx, candidate.ID, container.RemoveOptions{Force: true, RemoveVolumes: false}); err != nil && !errdefs.IsNotFound(err) {
					errs = append(errs, err)
				}
			}
		}
	}
	current, err := c.ContainerInspect(ctx, old.ID)
	if err != nil {
		return errors.Join(append(errs, err)...)
	}
	if current.ContainerJSONBase == nil || current.ID != old.ID {
		return errors.Join(append(errs, errors.New("原容器回滚身份信息缺失"))...)
	}
	if current.Name != old.Name {
		if err := c.ContainerRename(ctx, old.ID, name); err != nil {
			errs = append(errs, err)
		}
	}
	for net, ep := range nets.EndpointsConfig {
		if current.NetworkSettings == nil || current.NetworkSettings.Networks[net] == nil {
			if err := c.NetworkConnect(ctx, net, old.ID, ep); err != nil {
				errs = append(errs, err)
			}
		}
	}
	if _, err := c.ContainerUpdate(ctx, old.ID, container.UpdateConfig{RestartPolicy: old.HostConfig.RestartPolicy}); err != nil {
		errs = append(errs, err)
	}
	if err := c.ContainerStart(ctx, old.ID, container.StartOptions{}); err != nil {
		errs = append(errs, err)
	}
	return errors.Join(errs...)
}

func selfUpdateSecrets(j types.ContainerJSON) []string {
	var secrets []string
	if j.Config != nil {
		for _, env := range j.Config.Env {
			if _, value, ok := strings.Cut(env, "="); ok && value != "" {
				secrets = append(secrets, value)
			}
		}
	}
	return secrets
}

func redactSelfUpdate(text string, secrets []string) string {
	sort.Slice(secrets, func(i, j int) bool { return len(secrets[i]) > len(secrets[j]) })
	for _, secret := range secrets {
		if secret != "" {
			text = strings.ReplaceAll(text, secret, "***")
		}
	}
	return redactErr(errors.New(common.Redact(text)))
}
