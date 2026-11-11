// Package api 提供 Dockerman 的 HTTP 接口。
package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"

	"dockerman/internal/engine"
	"dockerman/internal/project"
	"dockerman/internal/store"
)

type Server struct {
	mu       sync.RWMutex
	Engine   *engine.Client
	Projects *project.Manager
	Store    *store.Store
	DataDir  string
	Web      http.FileSystem
}

// engine 在并发读时取当前引擎;切换地址时由写锁保护。
func (s *Server) engine() *engine.Client {
	s.mu.RLock(); defer s.mu.RUnlock()
	return s.Engine
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)

	// 登录认证(opt-in,默认关闭;关闭时中间件完全放行)
	mux.HandleFunc("GET /api/auth/status", s.authStatus)
	mux.HandleFunc("POST /api/auth/login", s.authLogin)
	mux.HandleFunc("POST /api/auth/logout", s.authLogout)
	mux.HandleFunc("GET /api/auth/me", s.authMe)
	mux.HandleFunc("POST /api/auth/change-password", s.authChangePassword)
	mux.HandleFunc("POST /api/auth/change-username", s.authChangeUsername)
	mux.HandleFunc("GET /api/auth/config", s.authConfig)
	mux.HandleFunc("POST /api/auth/config", s.authConfig)
	mux.HandleFunc("GET /api/overview", s.overview)
	mux.HandleFunc("GET /api/settings", s.getSettings)
	mux.HandleFunc("PUT /api/settings", s.putSettings)
	mux.HandleFunc("GET /api/settings/kv", s.listKV)
	mux.HandleFunc("GET /api/settings/kv/{key}", s.getKV)
	mux.HandleFunc("POST /api/settings/kv/{key}", s.setKV)
	mux.HandleFunc("GET /api/settings/lan-addresses", s.lanAddresses)

	mux.HandleFunc("GET /api/containers", s.listContainers)
	mux.HandleFunc("POST /api/containers", s.createContainer)
	mux.HandleFunc("GET /api/containers/{id}", s.getContainer)
	mux.HandleFunc("POST /api/containers/{id}/{action}", s.containerAction)
	mux.HandleFunc("DELETE /api/containers/{id}", s.removeContainer)
	mux.HandleFunc("GET /api/containers/{id}/logs", s.containerLogs)
	mux.HandleFunc("GET /api/containers/{id}/exec", s.containerExec)
	mux.HandleFunc("POST /api/containers/batch", s.containerBatch)
	mux.HandleFunc("POST /api/containers/{id}/recreate", s.recreateContainer)
	mux.HandleFunc("GET /api/containers/{id}/stats", s.containerStats)
	mux.HandleFunc("GET /api/container-remarks", s.listContainerRemarks)
	mux.HandleFunc("PUT /api/container-remarks/{name}", s.updateContainerRemark)

	mux.HandleFunc("GET /api/images", s.listImages)
	mux.HandleFunc("GET /api/images/{id}", s.getImage)
	mux.HandleFunc("POST /api/images/pull", s.pullImage)
	mux.HandleFunc("POST /api/images/check-updates", s.checkImageUpdates)
	mux.HandleFunc("POST /api/images/{id}/tag", s.tagImage)
	mux.HandleFunc("DELETE /api/images/{id}", s.removeImage)
	mux.HandleFunc("GET /api/images/{id}/history", s.imageHistory)
	mux.HandleFunc("GET /api/images/{id}/export", s.exportImage)
	mux.HandleFunc("POST /api/images/import", s.importImage)
	mux.HandleFunc("POST /api/images/updates/apply", s.applyImageUpdates)
	mux.HandleFunc("POST /api/images/batch-remove", s.batchRemoveImages)
	mux.HandleFunc("POST /api/images/untag", s.removeImageTag)
	mux.HandleFunc("POST /api/images/mirrors/check", s.mirrorCheckHandler)
	mux.HandleFunc("GET /api/images/ghcr-acceleration", s.getGHCR)
	mux.HandleFunc("PUT /api/images/ghcr-acceleration", s.putGHCR)
	mux.HandleFunc("GET /api/image-registry", s.listImageRegistries)
	mux.HandleFunc("POST /api/image-registry", s.updateImageRegistries)
	mux.HandleFunc("GET /api/images/build-cache", s.listBuildCache)
	mux.HandleFunc("POST /api/images/build-cache/prune", s.pruneBuildCache)

	mux.HandleFunc("GET /api/volumes", s.listVolumes)
	mux.HandleFunc("GET /api/volumes/usage", s.volumeUsage)
	mux.HandleFunc("POST /api/volumes", s.createVolume)
	mux.HandleFunc("DELETE /api/volumes/{name}", s.removeVolume)
	mux.HandleFunc("GET /api/networks", s.listNetworks)
	mux.HandleFunc("POST /api/networks", s.createNetwork)
	mux.HandleFunc("DELETE /api/networks/{id}", s.removeNetwork)
	mux.HandleFunc("PUT /api/networks/{id}", s.updateNetwork)
	mux.HandleFunc("POST /api/prune", s.prune)
	mux.HandleFunc("GET /api/cleanup/candidates", s.cleanupCandidates)
	mux.HandleFunc("GET /api/ports", s.listPorts)
	mux.HandleFunc("POST /api/ports/notes", s.setPortNote)
	mux.HandleFunc("POST /api/ports/allocate", s.allocatePorts)
	mux.HandleFunc("POST /api/ports/release", s.releasePorts)
	mux.HandleFunc("GET /api/self-update", s.selfUpdateInfo)
	mux.HandleFunc("POST /api/self-update", s.selfUpdate)
	mux.HandleFunc("GET /api/docker/daemon-config", s.getDaemonConfig)
	mux.HandleFunc("PUT /api/docker/daemon-config", s.putDaemonConfig)

	mux.HandleFunc("GET /api/navigation", s.listNavigation)
	mux.HandleFunc("DELETE /api/navigation/{container}", s.resetNavigation)
	mux.HandleFunc("GET /api/navigation/categories", s.listNavigationCategories)
	mux.HandleFunc("POST /api/navigation/rebuild", s.rebuildNavigation)
	mux.HandleFunc("PUT /api/navigation/categories", s.setNavigationCategories)
	mux.HandleFunc("PUT /api/navigation/{container}", s.updateNavigation)

	mux.HandleFunc("GET /api/appstore/source-status", s.appStoreSourceStatus)
	mux.HandleFunc("POST /api/appstore/source-retest", s.appStoreSourceRetest)
	mux.HandleFunc("GET /api/appstore/apps", s.listAppStoreApps)
	mux.HandleFunc("GET /api/appstore/apps/{id}", s.getAppStoreApp)
	mux.HandleFunc("GET /api/appstore/apps/{id}/vars", s.getAppStoreVars)
	mux.HandleFunc("POST /api/appstore/render", s.renderAppStore)

	mux.HandleFunc("GET /api/tutorials", s.listTutorials)
	mux.HandleFunc("PUT /api/tutorials/source", s.setTutorialSource)
	mux.HandleFunc("GET /api/tutorials/{slug}", s.getTutorial)
	mux.HandleFunc("GET /api/system/diagnostics", s.diagnostics)
	mux.HandleFunc("GET /api/system/events", s.systemEvents)
	mux.HandleFunc("GET /api/system/metrics/history", s.metricHistory)
	mux.HandleFunc("GET /api/system/stats", s.systemStats)
	mux.HandleFunc("GET /api/system/disk-usage", s.systemDiskUsage)
	mux.HandleFunc("GET /api/system/info", s.systemInfo)
	mux.HandleFunc("GET /api/notifications", s.listNotifications)
	mux.HandleFunc("GET /api/notifications/summary", s.notificationSummary)
	mux.HandleFunc("POST /api/notifications/read-all", s.markAllNotificationsRead)
	mux.HandleFunc("POST /api/notifications/{id}/read", s.markNotificationRead)
	mux.HandleFunc("DELETE /api/notifications/{id}", s.deleteNotification)
	mux.HandleFunc("DELETE /api/notifications", s.clearNotifications)
	mux.HandleFunc("GET /api/notification-channels", s.listChannels)
	mux.HandleFunc("POST /api/notification-channels", s.createChannel)
	mux.HandleFunc("PUT /api/notification-channels/{id}", s.updateChannel)
	mux.HandleFunc("DELETE /api/notification-channels/{id}", s.deleteChannel)
	mux.HandleFunc("POST /api/notification-channels/{id}/test", s.testChannel)
	mux.HandleFunc("GET /api/tasks", s.listTasks)
	mux.HandleFunc("POST /api/tasks", s.createTask)
	mux.HandleFunc("PUT /api/tasks/{id}", s.updateTask)
	mux.HandleFunc("DELETE /api/tasks/{id}", s.deleteTask)
	mux.HandleFunc("POST /api/tasks/{id}/run", s.runTaskNow)
	mux.HandleFunc("POST /api/tasks/{id}/enabled", s.toggleTask)
	mux.HandleFunc("GET /api/tasks/cron-preview", s.cronPreview)
	mux.HandleFunc("POST /api/tasks/batch", s.batchTasks)
	mux.HandleFunc("GET /api/tasks/{id}/history", s.taskHistory)
	mux.HandleFunc("GET /api/image-updates", s.getImageUpdates)
	mux.HandleFunc("POST /api/image-updates/clear", s.clearImageUpdate)

	mux.HandleFunc("GET /api/projects", s.listProjects)
	mux.HandleFunc("POST /api/projects", s.createProject)
	mux.HandleFunc("GET /api/projects/{name}", s.getProject)
	mux.HandleFunc("GET /api/projects/{name}/compose", s.getProjectCompose)
	mux.HandleFunc("PUT /api/projects/{name}/compose", s.saveProjectCompose)
	mux.HandleFunc("POST /api/projects/{name}/{action}", s.projectAction)
	mux.HandleFunc("DELETE /api/projects/{name}", s.deleteProject)
	mux.HandleFunc("POST /api/projects/import", s.importProject)
	mux.HandleFunc("POST /api/projects/{name}/sync-git", s.syncComposeFromGit)
	mux.HandleFunc("GET /api/projects/{name}/git-source", s.getGitSource)
	mux.HandleFunc("GET /api/projects/{name}/remark", s.getRemark)
	mux.HandleFunc("PUT /api/projects/{name}/remark", s.putRemark)
	mux.HandleFunc("GET /api/projects/{name}/history", s.listHistory)
	mux.HandleFunc("GET /api/projects/{name}/history/{id}", s.getHistory)
	mux.HandleFunc("POST /api/projects/{name}/history/{id}/restore", s.restoreHistory)
	mux.HandleFunc("POST /api/compose/preflight", s.composePreflightHandler)
	mux.HandleFunc("POST /api/compose/diff", s.composeDiffHandler)

	// AI 连接(OpenAI 兼容端点,纯本地存储与转发)
	mux.HandleFunc("GET /api/ai/connections", s.listAIConnections)
	mux.HandleFunc("POST /api/ai/connections", s.saveAIConnection)
	mux.HandleFunc("DELETE /api/ai/connections/{id}", s.deleteAIConnection)
	mux.HandleFunc("POST /api/ai/connections/{id}/default", s.setDefaultAI)
	mux.HandleFunc("POST /api/ai/test", s.aiTest)
	mux.HandleFunc("POST /api/ai/models", s.aiModels)
	mux.HandleFunc("POST /api/ai/compose/generate", s.aiGenerateCompose)
	mux.HandleFunc("GET /api/projects/{name}/logs", s.projectLogs)

	mux.HandleFunc("GET /api/", func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusNotFound, "接口不存在")
	})

	// 静态前端 + SPA 回退
	if s.Web != nil {
		fileServer := http.FileServer(s.Web)
		mux.Handle("/", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeError(w, http.StatusNotFound, "接口不存在")
				return
			}
			p := strings.TrimPrefix(r.URL.Path, "/")
			if p == "" { p = "index.html" }
			if f, err := s.Web.Open(p); err == nil {
				_ = f.Close()
				fileServer.ServeHTTP(w, r)
				return
			}
			// 未知前端路径回到入口页(支持刷新)
			r2 := r.Clone(r.Context())
			r2.URL.Path = "/"
			fileServer.ServeHTTP(w, r2)
		}))
	} else {
		mux.HandleFunc("/", func(w http.ResponseWriter, _ *http.Request) {
			writeJSON(w, http.StatusOK, map[string]string{"message": "Dockerman 后端已运行;前端产物未加载"})
		})
	}
	return recoverMiddleware(jsonMiddleware(s.authMiddleware(mux)))
}

func jsonMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			w.Header().Set("Content-Type", "application/json; charset=utf-8")
		}
		next.ServeHTTP(w, r)
	})
}

func recoverMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				writeError(w, http.StatusInternalServerError, fmt.Sprintf("服务器内部错误: %v", v))
			}
		}()
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}

// engineError 把引擎错误翻译成对用户友好的中文与合适状态码。
func engineError(w http.ResponseWriter, err error) {
	var ee *engine.Error
	if ok := asEngineError(err, &ee); ok {
		status := ee.Status
		if status < 400 || status > 599 { status = http.StatusBadGateway }
		writeError(w, status, "Docker 引擎返回错误: "+ee.Message)
		return
	}
	writeError(w, http.StatusBadGateway, "无法连接 Docker 引擎: "+err.Error())
}

func asEngineError(err error, target **engine.Error) bool {
	// errors.As 的轻量等价实现,避免引入包装误差。
	for err != nil {
		if e, ok := err.(*engine.Error); ok { *target = e; return true }
		u, ok := err.(interface{ Unwrap() error })
		if !ok { break }
		err = u.Unwrap()
	}
	return false
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	if err := dec.Decode(dst); err != nil { return fmt.Errorf("请求体格式无效: %w", err) }
	return nil
}
