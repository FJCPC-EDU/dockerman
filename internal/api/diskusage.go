package api

import (
	"net/http"
)

// systemDiskUsage 返回 Docker 存储占用分类明细(对齐原项目 getDiskUsage)。
// 数据来自引擎 /system/df,纯读取,不修改任何资源。
func (s *Server) systemDiskUsage(w http.ResponseWriter, r *http.Request) {
	df, err := s.engine().SystemDF(r.Context())
	if err != nil {
		engineError(w, err)
		return
	}
	回收估算 := df.BuildCacheSize // 构建缓存通常可安全回收
	writeJSON(w, http.StatusOK, map[string]any{
		"layersSize":      df.LayersSize,
		"imagesSize":      df.ImagesSize,
		"containersSize":  df.ContainersSize,
		"volumesSize":     df.VolumesSize,
		"buildCacheSize":  df.BuildCacheSize,
		"imagesCount":     df.ImagesCount,
		"containersCount": df.ContainersCount,
		"volumesCount":    df.VolumesCount,
		"buildCacheCount": df.BuildCacheCount,
		"reclaimable":    回收估算,
		"note":            "来自 Docker /system/df;镜像为独占层大小,共享层计入 LayersSize",
	})
}