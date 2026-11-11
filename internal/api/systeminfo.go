package api

import (
	"net/http"
)

// systemInfo 返回真实引擎/系统信息(对齐原项目 getSystemInfo),纯读取、不改任何配置。
func (s *Server) systemInfo(w http.ResponseWriter, r *http.Request) {
	info, err := s.engine().Info(r.Context())
	if err != nil {
		engineError(w, err)
		return
	}
	v, _ := s.engine().Ping(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{
		"serverVersion":   info.ServerVersion,
		"apiVersion":      v.APIVersion,
		"engineVersion":   v.Version,
		"os":              v.OS,
		"arch":            v.Arch,
		"driver":          info.Driver,
		"operatingSystem": info.OperatingSystem,
		"ncpu":            info.NCPU,
		"memTotal":        info.MemTotal,
		"containers":      info.Containers,
		"running":         info.ContainersRunning,
		"paused":          info.ContainersPaused,
		"stopped":         info.ContainersStopped,
		"images":          info.Images,
		"projectRoot":     s.Projects.Root,
	})
}