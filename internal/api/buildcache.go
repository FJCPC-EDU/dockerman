package api

import (
	"net/http"
)

// listBuildCache 返回 Docker 构建缓存明细。
func (s *Server) listBuildCache(w http.ResponseWriter, r *http.Request) {
	items, total, err := s.engine().BuildCache(r.Context())
	if err != nil {
		engineError(w, err)
		return
	}
	使用中 := 0
	for _, e := range items { if e.InUse { 使用中++ } }
	writeJSON(w, http.StatusOK, map[string]any{
		"items": items, "totalSize": total, "count": len(items), "activeCount": 使用中,
	})
}

// pruneBuildCache 清理构建缓存(可指定是否连在用的一起清)。
func (s *Server) pruneBuildCache(w http.ResponseWriter, r *http.Request) {
	all := r.URL.Query().Get("all") == "true"
	res, err := s.engine().PruneBuild(r.Context(), all)
	if err != nil {
		engineError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "构建缓存已清理", "deleted": len(res.Deleted), "spaceReclaimed": res.SpaceReclaimed,
	})
}