package docker

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/mount"
	"github.com/docker/docker/api/types/network"
	"github.com/docker/docker/api/types/registry"
	"github.com/docker/docker/client"
	"github.com/docker/go-connections/nat"
	"github.com/docker/go-connections/sockets"
)

var (
	selfUpdateOldID    = strings.Repeat("a", 64)
	selfUpdateNewID    = strings.Repeat("b", 64)
	selfUpdateHelperID = strings.Repeat("c", 64)
	selfUpdateImageID  = "sha256:" + strings.Repeat("d", 64)
)

const selfUpdateTestRef = "ghcr.nju.edu.cn/wjma-git/dockerman:latest"

func selfUpdateFixture() types.ContainerJSON {
	return types.ContainerJSON{
		ContainerJSONBase: &types.ContainerJSONBase{
			ID: selfUpdateOldID, Name: "/dockerman", Image: "sha256:" + strings.Repeat("e", 64), Platform: "linux",
			State: &types.ContainerState{Status: "running", Running: true, Health: &types.Health{Status: "healthy"}},
			HostConfig: &container.HostConfig{
				Binds:       []string{"/srv/dockerman/data:/data:rw", "/opt/stacks:/opt/stacks:rw", "/run/real-docker.sock:/var/run/docker.sock:rw"},
				NetworkMode: "dockerman_default", RestartPolicy: container.RestartPolicy{Name: container.RestartPolicyAlways},
				PortBindings: nat.PortMap{"10001/tcp": {{HostIP: "0.0.0.0", HostPort: "10001"}}},
				Resources:    container.Resources{Memory: 128 << 20}, CapDrop: []string{"NET_RAW"},
			},
		},
		Config: &container.Config{
			Hostname: selfUpdateOldID[:12], User: "1000:1000", Image: selfUpdateTestRef,
			Env:        []string{"TZ=Asia/Shanghai", "DOCKER_HOST=unix:///var/run/docker.sock", "APP_VALUE=private-env-value", "TOKEN=private-env-token"},
			Entrypoint: []string{selfUpdateBinary}, Cmd: []string{"serve"}, WorkingDir: "/app",
			ExposedPorts: nat.PortSet{"10001/tcp": {}}, StopSignal: "SIGTERM",
			Healthcheck: &container.HealthConfig{Test: []string{"CMD", "wget", "-qO-", "http://127.0.0.1:10001/api/health"}, Interval: 30 * time.Second, Timeout: 5 * time.Second, StartPeriod: 20 * time.Second, Retries: 3},
			Labels:      map[string]string{labelProject: "dockerman", labelService: "dockerman", "com.docker.compose.config-hash": "unchanged", "com.docker.compose.image": "old-image", "org.opencontainers.image.revision": "old-revision", "org.opencontainers.image.description": "stale", "custom": "preserved"},
		},
		Mounts: []types.MountPoint{
			{Type: mount.TypeBind, Source: "/srv/dockerman/data", Destination: "/data", RW: true, Propagation: mount.PropagationRPrivate},
			{Type: mount.TypeBind, Source: "/opt/stacks", Destination: "/opt/stacks", RW: true, Propagation: mount.PropagationRShared},
			{Type: mount.TypeBind, Source: "/run/real-docker.sock", Destination: selfUpdateSocketPath, RW: true},
		},
		NetworkSettings: &types.NetworkSettings{Networks: map[string]*network.EndpointSettings{
			"dockerman_default": {
				NetworkID: "network-id", EndpointID: "old-endpoint", IPAddress: "172.20.0.9", Gateway: "172.20.0.1",
				IPAMConfig: &network.EndpointIPAMConfig{IPv4Address: "172.20.0.9", IPv6Address: "fd00::9"},
				Aliases:    []string{"dockerman", "app-alias"}, MacAddress: "02:42:ac:14:00:09", DriverOpts: map[string]string{"custom": "value"},
			},
		}},
	}
}

type selfUpdateRoundTripper func(*http.Request) (*http.Response, error)

func (f selfUpdateRoundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

type selfUpdateFakeDocker struct {
	mu            sync.Mutex
	containers    map[string]*types.ContainerJSON
	image         types.ImageInspect
	daemonMirrors []string
	actions       []string
	fail          string
	health        string
	auth          string
	pullRef       string
	tagRef        string
	helperBody    string
	deleted       []string
	volumeDrop    bool
	healthSeen    bool
}

func newSelfUpdateDocker(t *testing.T) (*selfUpdateFakeDocker, *client.Client) {
	t.Helper()
	old := selfUpdateFixture()
	f := &selfUpdateFakeDocker{
		containers: map[string]*types.ContainerJSON{old.ID: &old}, health: "healthy",
		image: types.ImageInspect{ID: selfUpdateImageID, Os: "linux", Config: &container.Config{Entrypoint: []string{selfUpdateBinary}}},
	}
	server := httptest.NewServer(http.HandlerFunc(f.serve))
	u, _ := url.Parse(server.URL)
	httpTransport := &http.Transport{DisableKeepAlives: true}
	transport := selfUpdateRoundTripper(func(r *http.Request) (*http.Response, error) {
		r = r.Clone(r.Context())
		r.URL.Scheme, r.URL.Host, r.Host = u.Scheme, u.Host, u.Host
		return httpTransport.RoundTrip(r)
	})
	cli, err := client.NewClientWithOpts(func(c *client.Client) error {
		err := client.WithHost("unix:///var/run/docker.sock")(c)
		// The fake HTTP transport replaces Unix dialing, which Docker's Windows SDK does not implement.
		if errors.Is(err, sockets.ErrProtocolNotAvailable) {
			return nil
		}
		return err
	}, client.WithHTTPClient(&http.Client{Transport: transport}), client.WithVersion("1.47"))
	if err != nil {
		server.Close()
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cli.Close(); httpTransport.CloseIdleConnections(); server.Close() })
	return f, cli
}

func (f *selfUpdateFakeDocker) addHelper() {
	f.containers[selfUpdateHelperID] = &types.ContainerJSON{
		ContainerJSONBase: &types.ContainerJSONBase{ID: selfUpdateHelperID, Name: "/" + selfUpdateHelperName, Image: f.image.ID, Platform: "linux", State: &types.ContainerState{Status: "running", Running: true}},
		Config:            &container.Config{Entrypoint: []string{selfUpdateBinary}, Labels: map[string]string{selfUpdateHelperLabel: "helper", selfUpdateTargetLabel: selfUpdateOldID}},
	}
}

// addForeignContainer adds a live, unrelated container used as a genuinely foreign helper target.
func (f *selfUpdateFakeDocker) addForeignContainer() {
	f.containers[selfUpdateNewID] = &types.ContainerJSON{
		ContainerJSONBase: &types.ContainerJSONBase{ID: selfUpdateNewID, Name: "/other-service", State: &types.ContainerState{Status: "running", Running: true}},
		Config:            &container.Config{},
	}
}

func (f *selfUpdateFakeDocker) find(id string) *types.ContainerJSON {
	if id == "" {
		return nil
	}
	if j := f.containers[id]; j != nil {
		return j
	}
	for _, j := range f.containers {
		if strings.TrimPrefix(j.Name, "/") == id || strings.HasPrefix(j.ID, id) {
			return j
		}
	}
	return nil
}

func (f *selfUpdateFakeDocker) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p := strings.TrimPrefix(r.URL.Path, "/v1.47")
	f.actions = append(f.actions, r.Method+" "+p)
	w.Header().Set("Content-Type", "application/json")
	reply := func(value any) { _ = json.NewEncoder(w).Encode(value) }
	fail := func(code int) {
		w.WriteHeader(code)
		reply(map[string]string{"message": "injected failure private-env-value TOKEN=private-env-token"})
	}
	if p == "/info" {
		if f.fail == "info" {
			fail(http.StatusInternalServerError)
		} else {
			reply(map[string]any{
				"OSType": "linux", "Architecture": "amd64",
				"RegistryConfig": map[string]any{"Mirrors": f.daemonMirrors},
			})
		}
		return
	}
	if p == "/containers/json" {
		rows := []types.Container{}
		for _, j := range f.containers {
			rows = append(rows, types.Container{ID: j.ID, ImageID: j.Image})
		}
		reply(rows)
		return
	}
	if r.Method == "POST" && strings.HasPrefix(p, "/images/") && strings.HasSuffix(p, "/tag") {
		if f.fail == "tag" {
			f.fail = ""
			fail(http.StatusInternalServerError)
			return
		}
		f.tagRef = r.URL.Query().Get("repo") + ":" + r.URL.Query().Get("tag")
		w.WriteHeader(http.StatusCreated)
		return
	}
	if r.Method == "DELETE" && strings.HasPrefix(p, "/images/") {
		if !f.healthSeen {
			fail(http.StatusConflict)
			return
		}
		reply([]map[string]string{{"Deleted": strings.TrimPrefix(p, "/images/")}})
		return
	}
	if p == "/images/create" {
		f.auth = r.Header.Get(registry.AuthHeader)
		separator := ":"
		if strings.HasPrefix(r.URL.Query().Get("tag"), "sha256:") {
			separator = "@"
		}
		f.pullRef = r.URL.Query().Get("fromImage") + separator + r.URL.Query().Get("tag")
		if f.fail == "pull" {
			reply(map[string]string{"error": "credential echo registry-user registry-user-long-password private-env-token"})
		} else {
			reply(map[string]string{"status": "Downloaded newer image"})
		}
		return
	}
	if strings.HasPrefix(p, "/images/") && strings.HasSuffix(p, "/json") {
		reply(f.image)
		return
	}
	if p == "/containers/create" {
		b, _ := io.ReadAll(r.Body)
		var req struct {
			container.Config
			HostConfig       *container.HostConfig
			NetworkingConfig *network.NetworkingConfig
		}
		if err := json.Unmarshal(b, &req); err != nil {
			fail(http.StatusBadRequest)
			return
		}
		name := r.URL.Query().Get("name")
		if f.find(name) != nil {
			fail(http.StatusConflict)
			return
		}
		if (f.fail == "create" && name != selfUpdateHelperName) || (f.fail == "helper-create" && name == selfUpdateHelperName) {
			f.fail = ""
			fail(http.StatusInternalServerError)
			return
		}
		id := selfUpdateNewID
		if name == selfUpdateHelperName {
			id, f.helperBody = selfUpdateHelperID, string(b)
		}
		actualImage := f.image.ID
		if f.fail == "image-drift" && id == selfUpdateNewID {
			actualImage = "sha256:" + strings.Repeat("f", 64)
		}
		if f.fail == "foreign" && id == selfUpdateNewID {
			delete(req.Config.Labels, selfUpdatePreviousLabel)
		}
		if req.Config.Hostname == "" {
			req.Config.Hostname = id[:12]
		}
		networks := map[string]*network.EndpointSettings{}
		if req.NetworkingConfig != nil {
			networks = req.NetworkingConfig.EndpointsConfig
		}
		f.containers[id] = &types.ContainerJSON{
			ContainerJSONBase: &types.ContainerJSONBase{ID: id, Name: "/" + name, Image: actualImage, Platform: "linux", HostConfig: req.HostConfig, State: &types.ContainerState{Status: "created"}},
			Config:            &req.Config, NetworkSettings: &types.NetworkSettings{Networks: networks}, Mounts: selfUpdateFixture().Mounts,
		}
		w.WriteHeader(http.StatusCreated)
		if f.fail == "create-malformed" && id == selfUpdateNewID {
			f.fail = ""
			_, _ = io.WriteString(w, "{")
			return
		}
		reply(container.CreateResponse{ID: id, Warnings: []string{}})
		return
	}
	if strings.HasPrefix(p, "/networks/") {
		parts := strings.Split(strings.TrimPrefix(p, "/networks/"), "/")
		var req struct {
			Container      string
			EndpointConfig *network.EndpointSettings
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || (parts[1] == "connect" && req.EndpointConfig == nil) {
			fail(http.StatusBadRequest)
			return
		}
		j := f.find(req.Container)
		if j == nil {
			fail(http.StatusNotFound)
			return
		}
		if parts[1] == "disconnect" {
			delete(j.NetworkSettings.Networks, parts[0])
			if f.fail == "disconnect" {
				f.fail = ""
				fail(http.StatusInternalServerError)
				return
			}
		} else {
			j.NetworkSettings.Networks[parts[0]] = req.EndpointConfig
		}
		reply(map[string]any{})
		return
	}
	if strings.HasPrefix(p, "/containers/") {
		parts := strings.Split(strings.TrimPrefix(p, "/containers/"), "/")
		j := f.find(parts[0])
		if j == nil {
			fail(http.StatusNotFound)
			return
		}
		if r.Method == http.MethodDelete {
			f.volumeDrop = f.volumeDrop || r.URL.Query().Get("v") != ""
			if j.ID == selfUpdateOldID {
				if !f.healthSeen || f.fail == "remove-backup" {
					fail(http.StatusInternalServerError)
					return
				}
			}
			delete(f.containers, j.ID)
			f.deleted = append(f.deleted, j.ID)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		switch parts[1] {
		case "json":
			if j.Name == "/"+selfUpdateHelperName && f.fail == "helper-inspect" {
				fail(http.StatusInternalServerError)
				return
			}
			if j.ID == selfUpdateNewID && j.State.Running && j.State.Health != nil && j.State.Health.Status == "healthy" {
				f.healthSeen = true
			}
			reply(j)
		case "stop":
			j.State.Running, j.State.Status = false, "exited"
			if f.fail == "stop" && j.ID == selfUpdateOldID {
				f.fail = ""
				fail(http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case "update":
			var req container.UpdateConfig
			_ = json.NewDecoder(r.Body).Decode(&req)
			j.HostConfig.RestartPolicy = req.RestartPolicy
			if f.fail == "disable-restart" && j.ID == selfUpdateOldID {
				f.fail = ""
				fail(http.StatusInternalServerError)
				return
			}
			reply(container.ContainerUpdateOKBody{})
		case "rename":
			name := r.URL.Query().Get("name")
			if other := f.find(name); other != nil && other.ID != j.ID {
				fail(http.StatusConflict)
				return
			}
			j.Name = "/" + name
			if f.fail == "rename" {
				f.fail = ""
				fail(http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		case "start":
			if f.fail == "start" && j.ID == selfUpdateNewID {
				f.fail = ""
				fail(http.StatusInternalServerError)
				return
			}
			if f.fail == "helper-start-created" && j.ID == selfUpdateHelperID {
				fail(http.StatusInternalServerError)
				return
			}
			j.State.Running, j.State.Status = true, "running"
			if j.ID == selfUpdateNewID {
				j.State.Health = &types.Health{Status: f.health}
				if f.health == "none" {
					j.State.Health = nil
				}
				if f.health == "exited" {
					j.State.Running, j.State.Status = false, "exited"
				}
			}
			if f.fail == "helper-start-running" && j.ID == selfUpdateHelperID {
				fail(http.StatusInternalServerError)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			fail(http.StatusNotFound)
		}
		return
	}
	fail(http.StatusNotFound)
}

func TestSelfUpdateSocketBindUsesMostSpecificMount(t *testing.T) {
	for _, parent := range []bool{false, true} {
		f, cli := newSelfUpdateDocker(t)
		old := f.containers[selfUpdateOldID]
		want := "/run/real-docker.sock"
		if parent {
			old.Mounts[2].Source, old.Mounts[2].Destination = "/run/daemon", "/var/run"
			old.HostConfig.Binds[2] = "/run/daemon:/var/run:rw"
			want = "/run/daemon/docker.sock"
		}
		old.Mounts = append(old.Mounts, types.MountPoint{Type: mount.TypeBind, Source: "/host-root", Destination: "/"})
		_, source, err := inspectSelfUpdateTarget(context.Background(), cli, selfUpdateOldID)
		if err != nil || source != want {
			t.Fatalf("wrong real socket source with parent=%v: %q, %v", parent, source, err)
		}
	}
}

func TestSelfUpdateImageValidation(t *testing.T) {
	for _, ref := range []string{selfUpdateTestRef, "ghcr.io/owner/dockerman:v2", "registry.test:5000/group/dockerman@sha256:" + strings.Repeat("a", 64), "dockerman"} {
		if _, err := selfUpdateImage(ref); err != nil {
			t.Errorf("valid image %q: %v", ref, err)
		}
	}
	for _, ref := range []string{"nginx:latest", "owner/dockerman-other:latest", "https://registry.test/dockerman", "dockerman:latest\n", " dockerman", "sha256:" + strings.Repeat("a", 64)} {
		if _, err := selfUpdateImage(ref); err == nil {
			t.Errorf("accepted invalid image %q", ref)
		}
	}
	for _, args := range [][]string{nil, {"apply", selfUpdateOldID[:12], selfUpdateTestRef}, {"other", selfUpdateOldID, selfUpdateTestRef}, {"apply", selfUpdateOldID, "nginx:latest"}} {
		if err := RunSelfUpdate(args); err == nil {
			t.Errorf("accepted invalid CLI: %v", args)
		}
	}
}

func TestSelfUpdateConfigPreservesMountsAndSettings(t *testing.T) {
	old := selfUpdateFixture()
	old.HostConfig.Binds = append(old.HostConfig.Binds, "named-data:/named:ro", "/anonymous-bind")
	old.HostConfig.Mounts = []mount.Mount{{Type: mount.TypeVolume, Target: "/anonymous-mount", VolumeOptions: &mount.VolumeOptions{NoCopy: true, DriverConfig: &mount.Driver{Name: "local", Options: map[string]string{"custom": "preserved"}}}}}
	old.HostConfig.Tmpfs = map[string]string{"/tmp": "rw,size=16m"}
	old.Config.Volumes = map[string]struct{}{"/implicit": {}}
	old.Mounts = append(old.Mounts,
		types.MountPoint{Type: mount.TypeVolume, Name: "named-data", Source: "/var/lib/docker/volumes/named-data/_data", Destination: "/named", RW: false},
		types.MountPoint{Type: mount.TypeVolume, Name: "real-anonymous-bind", Destination: "/anonymous-bind", RW: true},
		types.MountPoint{Type: mount.TypeVolume, Name: "real-anonymous-mount", Destination: "/anonymous-mount", RW: true},
		types.MountPoint{Type: mount.TypeVolume, Name: "real-implicit-volume", Destination: "/implicit", RW: true},
		types.MountPoint{Type: mount.TypeTmpfs, Destination: "/tmp", RW: true},
	)
	before, _ := json.Marshal(old)
	cfg, host, nets, err := selfUpdateConfigs(old, selfUpdateTestRef, selfUpdateImageID, map[string]string{"org.opencontainers.image.revision": "new-revision", "org.opencontainers.image.version": "0.8.7"})
	if err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(old)
	if string(before) != string(after) {
		t.Fatal("mutated original inspect configuration")
	}
	if cfg.Hostname != "" || cfg.Image != selfUpdateTestRef || cfg.User != old.Config.User || !reflect.DeepEqual(cfg.Env, old.Config.Env) || !reflect.DeepEqual(cfg.Cmd, old.Config.Cmd) || !reflect.DeepEqual(cfg.Healthcheck, old.Config.Healthcheck) || !reflect.DeepEqual(cfg.ExposedPorts, old.Config.ExposedPorts) {
		t.Fatal("replacement config changed user/env/command/health/ports or retained old automatic hostname")
	}
	for key, value := range old.Config.Labels {
		if key != "com.docker.compose.image" && !strings.HasPrefix(key, "org.opencontainers.image.") && cfg.Labels[key] != value {
			t.Errorf("lost label %s", key)
		}
	}
	if cfg.Labels["com.docker.compose.image"] != selfUpdateImageID || cfg.Labels[selfUpdatePreviousLabel] != old.ID || cfg.Labels["org.opencontainers.image.revision"] != "new-revision" || cfg.Labels["org.opencontainers.image.version"] != "0.8.7" {
		t.Fatal("replacement must use new image provenance and retain compose/rollback labels")
	}
	if _, exists := cfg.Labels["org.opencontainers.image.description"]; exists {
		t.Fatal("stale OCI image label survived replacement")
	}
	wantBinds := append([]string{}, old.HostConfig.Binds...)
	wantBinds[len(wantBinds)-1] = "real-anonymous-bind:/anonymous-bind"
	if !reflect.DeepEqual(host.Binds, wantBinds) || !reflect.DeepEqual(host.RestartPolicy, old.HostConfig.RestartPolicy) || !reflect.DeepEqual(host.Resources, old.HostConfig.Resources) || !reflect.DeepEqual(host.PortBindings, old.HostConfig.PortBindings) || !reflect.DeepEqual(host.Tmpfs, old.HostConfig.Tmpfs) {
		t.Fatal("lost binds/restart/resources/ports/tmpfs")
	}
	if host.Mounts[0].Source != "real-anonymous-mount" || !reflect.DeepEqual(host.Mounts[0].VolumeOptions, old.HostConfig.Mounts[0].VolumeOptions) {
		t.Fatal("did not reuse the real anonymous volume name and options")
	}
	if len(host.Mounts) != 2 || host.Mounts[1].Source != "real-implicit-volume" || host.Mounts[1].VolumeOptions == nil || !host.Mounts[1].VolumeOptions.NoCopy {
		t.Fatal("did not preserve image-declared volume using its real name")
	}
	ep := nets.EndpointsConfig["dockerman_default"]
	original := old.NetworkSettings.Networks["dockerman_default"]
	if !reflect.DeepEqual(ep.Aliases, original.Aliases) || !reflect.DeepEqual(ep.IPAMConfig, original.IPAMConfig) || !reflect.DeepEqual(ep.DriverOpts, original.DriverOpts) || ep.MacAddress != original.MacAddress || ep.EndpointID != "" || ep.IPAddress != "" {
		t.Fatal("lost network aliases/static IP/options or reused operational endpoint state")
	}
}

func TestSelfUpdateConfigResetsExplicitOldIdentityAndKeepsAssignedPort(t *testing.T) {
	old := selfUpdateFixture()
	old.Config.Hostname = "custom-hostname"
	old.Config.Env = append(old.Config.Env, "DOCKERMAN_SELF_ID="+old.ID)
	old.HostConfig.PortBindings["10001/tcp"] = []nat.PortBinding{{HostPort: "0"}}
	old.NetworkSettings.Ports = nat.PortMap{"10001/tcp": {{HostIP: "0.0.0.0", HostPort: "49153"}}}
	cfg, host, _, err := selfUpdateConfigs(old, selfUpdateTestRef, selfUpdateImageID, nil)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Hostname != "" || strings.Contains(strings.Join(cfg.Env, "\n"), "DOCKERMAN_SELF_ID=") || host.PortBindings["10001/tcp"][0].HostPort != "49153" {
		t.Fatal("old explicit identity or auto-assigned port was not normalized")
	}
}

func TestSelfUpdateInfoAndTargetBoundaries(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	f, cli := newSelfUpdateDocker(t)
	m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}
	status := m.SelfUpdateInfo(context.Background())
	if !status.Available || status.CurrentImage != selfUpdateTestRef || status.ContainerName != "dockerman" || status.Reason != "" {
		t.Fatalf("unexpected status: %+v", status)
	}
	b, _ := json.Marshal(status)
	var object map[string]any
	_ = json.Unmarshal(b, &object)
	if len(object) != 6 || object["available"] != true || object["reason"] != "" || object["current_image_id"] != f.containers[selfUpdateOldID].Image || object["container_id"] != selfUpdateOldID {
		t.Fatalf("wrong public JSON: %s", b)
	}
	m.selfID = "dockerman"
	if status := m.SelfUpdateInfo(context.Background()); status.Available || status.Reason == "" {
		t.Fatal("accepted a container name as hostname identity")
	}
	t.Setenv("DOCKERMAN_SELF_ID", selfUpdateOldID)
	if !m.SelfUpdateInfo(context.Background()).Available {
		t.Fatal("explicit full self ID should support a custom hostname")
	}
	if f.containers[selfUpdateOldID].State.Running != true {
		t.Fatal("info changed the old service")
	}
	for name, mutate := range map[string]func(*types.ContainerJSON){
		"foreign-image":            func(j *types.ContainerJSON) { j.Config.Image = "nginx:latest" },
		"identity-mismatch":        func(j *types.ContainerJSON) { j.ID = strings.Repeat("f", 64) },
		"windows":                  func(j *types.ContainerJSON) { j.Platform = "windows" },
		"auto-remove":              func(j *types.ContainerJSON) { j.HostConfig.AutoRemove = true },
		"swarm":                    func(j *types.ContainerJSON) { j.Config.Labels["com.docker.swarm.service.id"] = "service" },
		"no-healthcheck":           func(j *types.ContainerJSON) { j.Config.Healthcheck.Test = []string{"NONE"} },
		"tcp-engine":               func(j *types.ContainerJSON) { j.Config.Env = append(j.Config.Env, "DOCKER_HOST=tcp://host:2375") },
		"no-data":                  func(j *types.ContainerJSON) { j.Mounts = j.Mounts[1:] },
		"no-socket":                func(j *types.ContainerJSON) { j.Mounts = j.Mounts[:2] },
		"missing-volume-name":      func(j *types.ContainerJSON) { j.Mounts[0].Type = mount.TypeVolume },
		"shared-network-namespace": func(j *types.ContainerJSON) { j.HostConfig.NetworkMode = "container:other" },
	} {
		t.Run(name, func(t *testing.T) {
			fake, c := newSelfUpdateDocker(t)
			fake.addHelper()
			mutate(fake.containers[selfUpdateOldID])
			if err := runSelfUpdate(context.Background(), c, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err == nil {
				t.Fatal("accepted unsupported or foreign target")
			}
			for _, action := range fake.actions {
				if !strings.HasPrefix(action, "GET ") {
					t.Fatalf("changed target before boundary validation: %s", action)
				}
			}
		})
	}
}

func TestSelfUpdateInfoChecksHelperWithoutMutation(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"absent", "running", "created", "restarting", "running-previous", "stopped", "stopped-previous", "dead", "foreign", "foreign-target", "stale-target", "no-state", "helper-inspect"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			if mode != "absent" {
				f.addHelper()
				helper := f.containers[selfUpdateHelperID]
				if strings.HasSuffix(mode, "-previous") {
					f.containers[selfUpdateOldID].Config.Labels[selfUpdatePreviousLabel] = selfUpdateNewID
					helper.Config.Labels[selfUpdateTargetLabel] = selfUpdateNewID
				}
				switch mode {
				case "created":
					helper.State.Running, helper.State.Status = false, "created"
				case "restarting":
					helper.State.Running, helper.State.Restarting, helper.State.Status = false, true, "restarting"
				case "stopped", "stopped-previous", "foreign", "foreign-target":
					helper.State.Running, helper.State.Status = false, "exited"
				case "dead":
					helper.State.Running, helper.State.Dead, helper.State.Status = false, true, "dead"
				case "no-state":
					helper.State = nil
				case "helper-inspect":
					f.fail = mode
				}
				if mode == "foreign" {
					delete(helper.Config.Labels, selfUpdateHelperLabel)
				}
				if mode == "foreign-target" {
					f.addForeignContainer()
					helper.Config.Labels[selfUpdateTargetLabel] = selfUpdateNewID
				}
				if mode == "stale-target" {
					// Target container was recreated outside self-update and no longer exists.
					helper.State.Running, helper.State.Status = false, "exited"
					helper.Config.Labels[selfUpdateTargetLabel] = selfUpdateNewID
				}
			}
			before, _ := json.Marshal(f.containers)
			status := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).SelfUpdateInfo(context.Background())
			wantAvailable := mode == "absent" || mode == "stopped" || mode == "stopped-previous" || mode == "dead" || mode == "stale-target"
			if status.Available != wantAvailable || (status.Reason == "") != wantAvailable || status.ContainerID != selfUpdateOldID || status.CurrentImageID != f.containers[selfUpdateOldID].Image {
				t.Fatalf("wrong helper status: %+v", status)
			}
			after, _ := json.Marshal(f.containers)
			if string(before) != string(after) || len(f.deleted) != 0 || f.volumeDrop {
				t.Fatal("info modified a container or deleted helper logs/volumes")
			}
			for _, action := range f.actions {
				if !strings.HasPrefix(action, "GET ") {
					t.Fatalf("info made a modifying request: %s", action)
				}
			}
			for _, secret := range []string{"private-env-value", "private-env-token"} {
				if strings.Contains(status.Reason, secret) {
					t.Fatal("helper inspection error leaked original environment values")
				}
			}
		})
	}
}

func TestSelfUpdateStartPassesCredentialsOnlyToPull(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	f, cli := newSelfUpdateDocker(t)
	m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}
	var logs []string
	if err := m.StartSelfUpdate(context.Background(), selfUpdateTestRef, "registry-user", "registry-user-long-password", nil, func(s string) { logs = append(logs, s) }); err != nil {
		t.Fatal(err)
	}
	auth, err := registry.DecodeAuthConfig(f.auth)
	if err != nil || auth.Username != "registry-user" || auth.Password != "registry-user-long-password" || auth.ServerAddress != "ghcr.nju.edu.cn" {
		t.Fatalf("wrong one-time registry auth: %v", err)
	}
	for _, secret := range []string{"registry-user", "registry-user-long-password", "private-env-value", "private-env-token", f.auth} {
		if strings.Contains(f.helperBody+strings.Join(logs, "\n"), secret) {
			t.Fatal("credential or original environment leaked into helper config/logs")
		}
	}
	helper := f.containers[selfUpdateHelperID]
	if helper.Config.Image != f.image.ID || !reflect.DeepEqual([]string(helper.Config.Cmd), []string{"--self-update", "apply", selfUpdateOldID, f.image.ID}) || helper.HostConfig.Mounts[0].Source != "/run/real-docker.sock" || helper.HostConfig.Mounts[0].Target != selfUpdateSocketPath || helper.Config.Healthcheck.Test[0] != "NONE" {
		t.Fatal("helper did not use the pulled immutable image, fixed CLI and actual socket")
	}
	if !f.containers[selfUpdateOldID].State.Running || strings.Contains(strings.Join(f.actions, "\n"), selfUpdateOldID+"/stop") || f.volumeDrop {
		t.Fatal("request process stopped the old service or removed a volume")
	}
	joined := strings.Join(f.actions, "\n")
	if strings.Index(joined, "POST /images/create") > strings.Index(joined, "POST /containers/create") {
		t.Fatal("helper created before successful pull")
	}
}

func TestSelfUpdateConcurrentRequestsLaunchOneHelper(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	f, cli := newSelfUpdateDocker(t)
	m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	results := make(chan error, 2)
	for i := 0; i < 2; i++ {
		go func() { results <- m.StartSelfUpdate(ctx, selfUpdateTestRef, "", "", nil, nil) }()
	}
	launched := 0
	for i := 0; i < 2; i++ {
		if <-results == nil {
			launched++
		}
	}
	if launched != 1 || f.containers[selfUpdateHelperID] == nil || !f.containers[selfUpdateHelperID].State.Running || !f.containers[selfUpdateOldID].State.Running || f.volumeDrop {
		t.Fatalf("concurrent requests launched %d helpers or changed the old service", launched)
	}
}

func TestSelfUpdatePullFailureLeavesOldService(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	f, cli := newSelfUpdateDocker(t)
	f.fail = "pull"
	var logs []string
	err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), selfUpdateTestRef, "registry-user", "registry-user-long-password", nil, func(s string) { logs = append(logs, s) })
	if err == nil || !f.containers[selfUpdateOldID].State.Running || f.containers[selfUpdateHelperID] != nil {
		t.Fatal("pull failure did not preserve the old service")
	}
	for _, secret := range []string{"registry-user", "registry-user-long-password", "private-env-token"} {
		if strings.Contains(err.Error()+strings.Join(logs, "\n"), secret) {
			t.Fatal("pull failure leaked credentials")
		}
	}
}

func TestSelfUpdateHelperLaunchFailureRestoresMutableTag(t *testing.T) {
	for _, mode := range []string{"helper-create", "helper-start-created"} {
		t.Run(mode, func(t *testing.T) {
			t.Setenv("DOCKERMAN_SELF_ID", "")
			f, cli := newSelfUpdateDocker(t)
			f.fail = mode
			err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), selfUpdateTestRef, "", "", nil, nil)
			if err == nil || f.tagRef != selfUpdateTestRef || f.containers[selfUpdateOldID] == nil || !f.containers[selfUpdateOldID].State.Running {
				t.Fatalf("failed helper launch did not restore old tag/service: err=%v tag=%q", err, f.tagRef)
			}
		})
	}
}

func TestSelfUpdateHelperLockAndStartUncertainty(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"running", "foreign", "foreign-target", "finished", "finished-previous", "helper-start-running", "helper-start-created"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			if mode == "running" || mode == "foreign" || mode == "foreign-target" || mode == "finished" || mode == "finished-previous" {
				f.addHelper()
				if mode == "foreign-target" || mode == "finished-previous" {
					if mode == "foreign-target" {
						f.addForeignContainer()
					}
					f.containers[selfUpdateHelperID].Config.Labels[selfUpdateTargetLabel] = selfUpdateNewID
					if mode == "finished-previous" {
						f.containers[selfUpdateOldID].Config.Labels[selfUpdatePreviousLabel] = selfUpdateNewID
					}
				}
				if mode != "running" {
					f.containers[selfUpdateHelperID].State.Running = false
					f.containers[selfUpdateHelperID].State.Status = "exited"
				}
				if mode == "foreign" {
					f.containers[selfUpdateHelperID].Config.Labels = map[string]string{}
				}
			} else {
				f.fail = mode
			}
			err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), selfUpdateTestRef, "", "", nil, nil)
			wantErr := mode == "running" || mode == "foreign" || mode == "foreign-target" || mode == "helper-start-created"
			if (err != nil) != wantErr {
				t.Fatalf("unexpected start outcome: %v", err)
			}
			if f.volumeDrop {
				t.Fatal("helper cleanup removed volumes")
			}
			if (mode == "foreign" || mode == "foreign-target") && len(f.deleted) != 0 {
				t.Fatal("cleaned up a foreign same-name container")
			}
			if mode == "helper-start-running" && len(f.deleted) != 0 {
				t.Fatal("killed a helper after an ambiguous successful start")
			}
		})
	}
}

func TestSelfUpdateHelperIdentityAndImageBoundaries(t *testing.T) {
	for _, mode := range []string{"helper-label", "helper-target", "helper-image", "helper-short-id", "image-os", "image-entrypoint", "target-short-id"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			f.addHelper()
			target := selfUpdateOldID
			switch mode {
			case "helper-label":
				delete(f.containers[selfUpdateHelperID].Config.Labels, selfUpdateHelperLabel)
			case "helper-target":
				f.containers[selfUpdateHelperID].Config.Labels[selfUpdateTargetLabel] = selfUpdateNewID
			case "helper-image":
				f.containers[selfUpdateHelperID].Image = "sha256:" + strings.Repeat("f", 64)
			case "helper-short-id":
				f.containers[selfUpdateHelperID].ID = selfUpdateHelperID[:12]
			case "image-os":
				f.image.Os = "windows"
			case "image-entrypoint":
				f.image.Config.Entrypoint = []string{"sh", "-c", "other"}
			case "target-short-id":
				target = target[:12]
			}
			if err := runSelfUpdate(context.Background(), cli, target, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err == nil {
				t.Fatal("accepted wrong helper identity/image or ambiguous target")
			}
			for _, action := range f.actions {
				if !strings.HasPrefix(action, "GET ") {
					t.Fatalf("changed an unvalidated target: %s", action)
				}
			}
		})
	}
}

func TestSelfUpdateHelperCommitsOnlyAfterHealthy(t *testing.T) {
	f, cli := newSelfUpdateDocker(t)
	f.addHelper()
	if err := runSelfUpdate(context.Background(), cli, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err != nil {
		t.Fatal(err)
	}
	if f.containers[selfUpdateOldID] != nil || f.containers[selfUpdateNewID] == nil || !f.containers[selfUpdateNewID].State.Running || !f.healthSeen || f.volumeDrop {
		t.Fatal("healthy replacement did not commit without removing volumes")
	}
	fresh := f.containers[selfUpdateNewID]
	if fresh.Name != "/dockerman" || fresh.Config.Hostname != selfUpdateNewID[:12] || fresh.HostConfig.RestartPolicy.Name != container.RestartPolicyAlways || fresh.Config.Labels["com.docker.compose.config-hash"] != "unchanged" {
		t.Fatal("replacement did not retain original service config and a fresh self identity")
	}
	joined := strings.Join(f.actions, "\n")
	stop := strings.Index(joined, "POST /containers/"+selfUpdateOldID+"/stop")
	create := strings.Index(joined, "POST /containers/create")
	start := strings.Index(joined, "POST /containers/"+selfUpdateNewID+"/start")
	remove := strings.Index(joined, "DELETE /containers/"+selfUpdateOldID)
	if stop < 0 || create < stop || start < create || remove < start {
		t.Fatal("update did not follow stop/create/start/health/remove order")
	}
}

func TestSelfUpdateHelperRollbackFailuresAndCanceledParent(t *testing.T) {
	for _, mode := range []string{"stop", "disable-restart", "rename", "disconnect", "create", "create-malformed", "start", "image-drift", "unhealthy", "none", "exited", "starting"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			f.addHelper()
			f.fail = mode
			if mode == "unhealthy" || mode == "none" || mode == "exited" || mode == "starting" {
				f.health = mode
			}
			ctx := context.Background()
			if mode == "starting" {
				var cancel context.CancelFunc
				ctx, cancel = context.WithTimeout(ctx, 100*time.Millisecond)
				defer cancel()
			}
			var logs []string
			err := runSelfUpdate(ctx, cli, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], func(s string) { logs = append(logs, s) })
			if err == nil {
				t.Fatal("failure unexpectedly committed")
			}
			old := f.containers[selfUpdateOldID]
			if old == nil || !old.State.Running || old.Name != "/dockerman" || old.HostConfig.RestartPolicy.Name != container.RestartPolicyAlways || f.containers[selfUpdateNewID] != nil || f.volumeDrop {
				t.Fatalf("failed to restore old container/name/restart policy or dropped volumes: %v", err)
			}
			ep := old.NetworkSettings.Networks["dockerman_default"]
			if ep == nil || ep.IPAMConfig.IPv4Address != "172.20.0.9" || !reflect.DeepEqual(ep.Aliases, []string{"dockerman", "app-alias"}) {
				t.Fatal("rollback lost network/static IP/aliases")
			}
			for _, secret := range []string{"private-env-value", "private-env-token"} {
				if strings.Contains(err.Error()+strings.Join(logs, "\n"), secret) {
					t.Fatal("rollback errors leaked original environment values")
				}
			}
		})
	}
}

func TestSelfUpdateRollbackDoesNotDeleteForeignContainer(t *testing.T) {
	f, cli := newSelfUpdateDocker(t)
	f.addHelper()
	f.fail = "foreign"
	if err := runSelfUpdate(context.Background(), cli, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err == nil {
		t.Fatal("foreign replacement should require manual recovery")
	}
	if f.containers[selfUpdateNewID] == nil || !f.containers[selfUpdateOldID].State.Running || f.volumeDrop {
		t.Fatal("rollback deleted a foreign container or failed to restart the old service")
	}
}

func TestSelfUpdateBackupRemoveFailureKeepsHealthyReplacement(t *testing.T) {
	f, cli := newSelfUpdateDocker(t)
	f.addHelper()
	f.fail = "remove-backup"
	if err := runSelfUpdate(context.Background(), cli, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err != nil {
		t.Fatal(err)
	}
	if !f.containers[selfUpdateNewID].State.Running || f.containers[selfUpdateOldID].State.Running || f.containers[selfUpdateOldID].HostConfig.RestartPolicy.Name != container.RestartPolicyDisabled || f.volumeDrop {
		t.Fatal("backup cleanup failure rolled back a healthy service or left an auto-restarting backup")
	}
}
func TestSelfUpdateHelperTagsPulledImageBeforeSwap(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"tag_ok", "tag_fails"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			f.addHelper()
			tag := "ghcr.io/team/dockerman:latest"
			if mode == "tag_fails" {
				f.fail = "tag"
			}
			var logs []string
			err := runSelfUpdate(context.Background(), cli, selfUpdateOldID, selfUpdateTestRef, tag, selfUpdateHelperID, func(s string) { logs = append(logs, s) })
			if err != nil {
				t.Fatalf("tagging blocked the swap: %v", err)
			}
			if mode == "tag_ok" {
				if f.tagRef != tag {
					t.Fatalf("image was not tagged back: %q", f.tagRef)
				}
				if got := f.containers[selfUpdateNewID]; got == nil || got.Config.Image != tag {
					t.Fatalf("replacement container does not reference the tag: %+v", got)
				}
			} else if !strings.Contains(strings.Join(logs, "\n"), "补回镜像标签失败") {
				t.Fatal("tag failure was silent")
			}
		})
	}
}
