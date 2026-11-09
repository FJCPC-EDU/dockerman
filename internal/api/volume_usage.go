package api

import (
	"net/http"
)

// volumeUsage 返回每个卷被哪些容器挂载,让列表能显示真实的「使用中/容器数」。
func (s *Server) volumeUsage(w http.ResponseWriter, r *http.Request) {
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	using := map[string][]map[string]string{}
	for _, c := range containers {
		for _, m := range c.Mounts {
			if m.Name == "" {
				continue
			}
			using[m.Name] = append(using[m.Name], map[string]string{
				"name":   c.Name(),
				"id":     c.ID,
				"state":  c.State,
				"target": m.Destination,
			})
		}
	}
	writeJSON(w, http.StatusOK, using)
}