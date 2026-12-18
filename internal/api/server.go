package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"dockerman/internal/auth"
	"dockerman/internal/compose"
	"dockerman/internal/docker"
	"dockerman/internal/notify"
	"dockerman/internal/ops"
	"dockerman/internal/store"
	"dockerman/internal/tasks"
)

// Server owns every HTTP handler and implements tasks.Exec so scheduled tasks
// reuse the exact same business logic as manual operations.
type Server struct {
	db      *store.DB
	docker  *docker.Manager
	compose *compose.ManagerStore
	ops     *ops.Manager
	tasks   *tasks.Manager
	notify  *notify.Manager
	auth    *auth.Auth
	updates *docker.UpdateScanner

	dashboardMu         sync.Mutex
	dashboardCache      map[string]any
	dashboardAt         time.Time
	dashboardError      string
	dashboardRefreshing bool
	dashboardStarted    bool
	dashboardStopped    bool
	dashboardCtx        context.Context
	dashboardCancel     context.CancelFunc
	dashboardReady      chan struct{}
	dashboardWake       chan struct{}
	dashboardWG         sync.WaitGroup

	projectRefsMu      sync.RWMutex
	projectRefs        map[string]projectImageRefs
	projectRefsVersion uint64

	diskMu    sync.Mutex
	diskCache map[string]any
	diskAt    time.Time
}

// New wires the circular dependency by creating the Server first and only then
// handing it to tasks.New as the Exec implementation.
func New(db *store.DB, dm *docker.Manager, cm *compose.ManagerStore, om *ops.Manager, nm *notify.Manager, au *auth.Auth) *Server {
	ctx, cancel := context.WithCancel(context.Background())
	s := &Server{db: db, docker: dm, compose: cm, ops: om, notify: nm, auth: au,
		dashboardCtx: ctx, dashboardCancel: cancel, dashboardReady: make(chan struct{}), dashboardWake: make(chan struct{}, 1)}
	s.tasks = tasks.New(db, s, nm)
	s.updates = docker.NewUpdateScanner(dm, db)
	return s
}

// Background workers share the server lifetime, never the requesting browser's lifetime.
func (s *Server) StartTasks() {
	s.tasks.Start()
	s.startDashboard()
	s.updates.Start(s.dashboardCtx, s.scanImageRefs)
}
func (s *Server) StopTasks() {
	s.dashboardMu.Lock()
	s.dashboardStopped = true
	s.dashboardCancel()
	s.dashboardMu.Unlock()
	s.updates.Stop()
	s.dashboardWG.Wait()
	s.tasks.Stop()
}

// One lazy snapshot per scan. A nil index means Docker was unavailable,
// while a missing key in a successful snapshot means no containers exist.
type projectStatusAdapter struct {
	list      func(context.Context) ([]docker.ContainerRow, error)
	once      sync.Once
	byProject map[string]compose.StatusInfo
}

func (a *projectStatusAdapter) ProjectStatus(ctx context.Context, project string) compose.StatusInfo {
	a.once.Do(func() {
		rows, err := a.list(ctx)
		if err != nil {
			return
		}
		a.byProject = make(map[string]compose.StatusInfo, len(rows)/2)
		for i := range rows {
			row := &rows[i]
			if row.Project == "" {
				continue
			}
			st := a.byProject[row.Project]
			st.Total++
			if row.State == "running" {
				st.Running++
			}
			a.byProject[row.Project] = st
		}
	})
	st := a.byProject[project]
	switch {
	case a.byProject == nil:
		st.Status = "unknown"
	case st.Running == 0:
		st.Status = "stopped"
	case st.Running == st.Total:
		st.Status = "running"
	default:
		st.Status = "partial"
	}
	return st
}

// Routes registers every endpoint. Auth and health routes stay unguarded by
// design (InitRoutes handles its own CSRF; health must work without a session).
func (s *Server) Routes(mux *http.ServeMux) {
	s.auth.InitRoutes(mux)

	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/health/ready", s.handleReady)

	g := func(fn http.HandlerFunc) http.HandlerFunc { return s.auth.Require(fn) }

	mux.HandleFunc("GET /api/dashboard", g(s.handleDashboard))
	mux.HandleFunc("GET /api/system", g(s.handleSystem))
	mux.HandleFunc("POST /api/system/update/check", g(s.handleSystemUpdateCheck))
	mux.HandleFunc("POST /api/system/update", g(s.handleSystemUpdate))

	mux.HandleFunc("GET /api/tasks", g(s.handleTasksList))
	mux.HandleFunc("POST /api/tasks", g(s.handleTasksCreate))
	mux.HandleFunc("GET /api/tasks/options", g(s.handleTasksOptions))
	mux.HandleFunc("GET /api/tasks/cron/describe", g(s.handleCronDescribe))
	mux.HandleFunc("PUT /api/tasks/{id}", g(s.handleTaskUpdate))
	mux.HandleFunc("DELETE /api/tasks/{id}", g(s.handleTaskDelete))
	mux.HandleFunc("POST /api/tasks/{id}/toggle", g(s.handleTaskToggle))
	mux.HandleFunc("POST /api/tasks/{id}/run", g(s.handleTaskRun))

	mux.HandleFunc("GET /api/runs", g(s.handleRunsList))
	mux.HandleFunc("GET /api/runs/{id}", g(s.handleRunGet))
	mux.HandleFunc("POST /api/runs/{id}/cancel", g(s.handleRunCancel))

	mux.HandleFunc("GET /api/compose/projects", g(s.handleProjects))
	mux.HandleFunc("POST /api/compose/projects", g(s.handleProjectCreate))
	mux.HandleFunc("POST /api/compose/scan", g(s.handleProjects))
	mux.HandleFunc("GET /api/compose/projects/{dir}", g(s.handleProjectDetail))
	mux.HandleFunc("POST /api/compose/projects/{dir}/configure", g(s.handleConfigure))
	mux.HandleFunc("GET /api/compose/projects/{dir}/files", g(s.handleFiles))
	mux.HandleFunc("GET /api/compose/projects/{dir}/file", g(s.handleFileGet))
	mux.HandleFunc("PUT /api/compose/projects/{dir}/file", g(s.handleFilePut))
	mux.HandleFunc("GET /api/compose/projects/{dir}/backups", g(s.handleBackups))
	mux.HandleFunc("POST /api/compose/projects/{dir}/restore", g(s.handleRestore))
	mux.HandleFunc("POST /api/compose/projects/{dir}/op", g(s.handleComposeOp))
	mux.HandleFunc("GET /api/compose/projects/{dir}/logs", g(s.handleComposeLogs))
	mux.HandleFunc("GET /api/compose/projects/{dir}/ps", g(s.handleComposePS))

	mux.HandleFunc("GET /api/containers", g(s.handleContainers))
	mux.HandleFunc("GET /api/containers/{id}", g(s.handleContainerDetail))
	mux.HandleFunc("POST /api/containers/{id}/op", g(s.handleContainerOp))
	mux.HandleFunc("GET /api/containers/{id}/logs", g(s.handleContainerLogs))
	mux.HandleFunc("GET /api/containers/{id}/stream", g(s.handleContainerStream))
	mux.HandleFunc("GET /api/containers/{id}/stats", g(s.handleContainerStats))
	mux.HandleFunc("GET /api/containers/{id}/files", g(s.handleContainerFiles))
	mux.HandleFunc("GET /api/containers/{id}/file", g(s.handleContainerFileGet))
	mux.HandleFunc("PUT /api/containers/{id}/file", g(s.handleContainerFilePut))
	mux.HandleFunc("DELETE /api/containers/{id}/file", g(s.handleContainerFileDelete))
	mux.HandleFunc("POST /api/containers/{id}/files/mkdir", g(s.handleContainerMkdir))
	mux.HandleFunc("POST /api/containers/{id}/exec", g(s.handleContainerExec))

	mux.HandleFunc("GET /api/images/updates", g(s.handleImageUpdates))
	mux.HandleFunc("POST /api/images/scan", g(s.handleImageScan))
	mux.HandleFunc("PUT /api/images/scan-settings", g(s.handleScanSettings))
	mux.HandleFunc("GET /api/compose/updates", g(s.handleComposeUpdates))
	mux.HandleFunc("GET /api/docker/settings", g(s.handleDockerSettings))
	mux.HandleFunc("PUT /api/docker/settings", g(s.handleDockerSettingsPut))
	mux.HandleFunc("POST /api/docker/settings/test", g(s.handleRegistryProbe))

	mux.HandleFunc("GET /api/host/files", g(s.handleHostFiles))
	mux.HandleFunc("GET /api/host/file", g(s.handleHostFileDownload))
	mux.HandleFunc("POST /api/host/files/upload", g(s.handleHostFileUpload))
	mux.HandleFunc("GET /api/mcp/settings", g(s.handleMCPSettings))
	mux.HandleFunc("GET /api/mcp/tools", g(s.handleMCPTools))
	mux.HandleFunc("PUT /api/mcp/settings", g(s.handleMCPSettingsPut))
	mux.HandleFunc("GET /api/navigation", g(s.handleNavigation))
	mux.HandleFunc("PUT /api/navigation", g(s.handleNavigationPut))

	mux.HandleFunc("GET /api/images", g(s.handleImages))
	mux.HandleFunc("GET /api/images/{id}", g(s.handleImageDetail))
	mux.HandleFunc("POST /api/images/pull", g(s.handleImagePull))
	mux.HandleFunc("DELETE /api/images/{id}", g(s.handleImageDelete))

	mux.HandleFunc("GET /api/volumes", g(s.handleVolumes))
	mux.HandleFunc("POST /api/volumes", g(s.handleVolumeCreate))
	mux.HandleFunc("GET /api/volumes/{name}", g(s.handleVolumeDetail))
	mux.HandleFunc("DELETE /api/volumes/{name}", g(s.handleVolumeDelete))

	mux.HandleFunc("GET /api/ports", g(s.handlePorts))

	mux.HandleFunc("GET /api/cleanup/preview", g(s.handleCleanupPreview))
	mux.HandleFunc("POST /api/cleanup/run", g(s.handleCleanupRun))

	mux.HandleFunc("GET /api/notify", g(s.handleNotifyGet))
	mux.HandleFunc("PUT /api/notify", g(s.handleNotifyPut))
	mux.HandleFunc("POST /api/notify/test", g(s.handleNotifyTest))
	mux.HandleFunc("POST /api/notify/simulate", g(s.handleNotifySimulate))
}

// disk caches the expensive DiskUsage call for 60s. When Docker is unreachable
// every byte field becomes null rather than a fabricated zero.
func (s *Server) invalidateDisk() {
	s.diskMu.Lock()
	s.diskCache = nil
	s.diskMu.Unlock()
	select {
	case s.dashboardWake <- struct{}{}:
	default:
	}
}

func (s *Server) disk(ctx context.Context) map[string]any {
	s.diskMu.Lock()
	if s.diskCache != nil && s.diskCache["available"] == true && time.Since(s.diskAt) < 60*time.Second {
		v := s.diskCache
		s.diskMu.Unlock()
		return v
	}
	s.diskMu.Unlock()

	dv, err := s.docker.Disk(ctx)
	var m map[string]any
	if err != nil || !dv.Available {
		note := dv.Note
		errText := dv.Error
		if err != nil && errText == "" {
			errText = err.Error()
		}
		out := nullDisk()
		if note != "" {
			out["note"] = note
		}
		if errText != "" {
			out["error"] = errText
		}
		m = out
	} else {
		m = diskMap(true, dv.ImagesBytes, dv.ContainersBytes, dv.VolumesBytes, dv.BuildCacheBytes, dv.ReclaimableBytes, dv.Note, dv.Error)
	}

	s.diskMu.Lock()
	s.diskCache, s.diskAt = m, time.Now()
	s.diskMu.Unlock()
	return m
}

func (s *Server) conn(r *http.Request) docker.Conn {
	return s.docker.ConnInfo(r.Context())
}

// scanProjects is shared by GET projects and POST scan.
func (s *Server) scanProjects(ctx context.Context) ([]compose.Project, error) {
	return s.compose.Scan(ctx, &projectStatusAdapter{list: s.docker.ListContainers})
}

// lockResource serializes conflicting manual ops on the same resource using the
// same lock table as scheduled/immediate tasks (tasks.Manager).
func (s *Server) lockResource(kind, target string) (func(), bool) {
	key := tasks.LockKey(kind, target)
	if !s.tasks.TryLock(key) {
		return nil, false
	}
	return func() { s.tasks.Unlock(key) }, true
}

// startOp runs a manual long operation under that shared resource lock, so a
// deploy and a stop on one project can never overlap (manual or scheduled).
func (s *Server) startOp(parent context.Context, kind, target string, fn ops.Fn) (int64, error) {
	unlock, ok := s.lockResource(kind, target)
	if !ok {
		return 0, fmt.Errorf("同一项目或容器已有操作正在执行，请等待完成后重试")
	}
	id, err := s.ops.Start(parent, kind, target, func(ctx context.Context, emit func(string)) error {
		defer unlock()
		defer s.invalidateDisk()
		return fn(ctx, emit)
	})
	if err != nil {
		unlock() // ops.Start 在 goroutine 启动前失败时释放
	}
	return id, err
}

// Execute is tasks.Exec. It is the single business-logic path for scheduled and
// immediately-run tasks; it never guesses that Docker rolled anything back.
func (s *Server) Execute(ctx context.Context, runID int64, kind, target, options string, emit func(string)) error {
	defer s.invalidateDisk()
	switch kind {
	case "container_start", "container_stop", "container_restart":
		op := strings.TrimPrefix(kind, "container_")
		return s.docker.ContainerOp(ctx, target, op, false)
	case "image_pull":
		return s.updates.PullImage(ctx, target, emit)
	case "compose_update":
		files, abs, err := s.compose.Selection(ctx, target)
		if err != nil {
			return err
		}
		if err := s.protectSelfProject(ctx, files, target); err != nil {
			return err
		}
		emit("定时任务：更新项目 " + target + "（先 pull 再 up -d）")
		if err := s.updateProject(ctx, target, files, abs, emit); err != nil {
			return err
		}
		s.compose.NoteLastOp(ctx, target, "update")
		return nil
	case "cleanup":
		var opts struct {
			Categories []string `json:"categories"`
		}
		if options != "" {
			if err := json.Unmarshal([]byte(options), &opts); err != nil {
				return fmt.Errorf("清理任务的 options 不是合法 JSON：%w", err)
			}
		}
		return s.docker.CleanupRun(ctx, opts.Categories, emit)
	default:
		return fmt.Errorf("未知任务类型：%s", kind)
	}
}
