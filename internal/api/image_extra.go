package api

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// imageHistory 返回镜像的构建历史层。
func (s *Server) imageHistory(w http.ResponseWriter, r *http.Request) {
	layers, err := s.engine().ImageHistory(r.Context(), r.PathValue("id"))
	if err != nil {
		engineError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, layers)
}

// exportImage 流式导出镜像为 tar。
func (s *Server) exportImage(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	// 取一个可读的 tag 作为文件名
	ref := id
	if imgs, err := s.engine().ListImages(r.Context()); err == nil {
		for _, img := range imgs {
			if img.ID != id {
				continue
			}
			if len(img.RepoTags) > 0 && img.RepoTags[0] != "<none>:<none>" {
				ref = img.RepoTags[0]
			}
			break
		}
	}
	文件名 := strings.NewReplacer("/", "_", ":", "_", "@", "_").Replace(ref) + ".tar"
	w.Header().Set("Content-Type", "application/x-tar")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, 文件名))
	w.Header().Set("Cache-Control", "no-store")
	if err := s.engine().ExportImage(r.Context(), ref, w); err != nil {
		// 响应头已发出,只能写一段文本提示
		_, _ = io.WriteString(w, "\n导出失败: "+err.Error()+"\n")
	}
}

// importImage 从上传的 tar 文件导入镜像。
func (s *Server) importImage(w http.ResponseWriter, r *http.Request) {
	// 限制 2 GiB
	r.Body = http.MaxBytesReader(w, r.Body, 2<<30)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		writeError(w, http.StatusBadRequest, "解析上传文件失败: "+err.Error())
		return
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, http.StatusBadRequest, "缺少上传文件(file 字段)")
		return
	}
	defer file.Close()
	输出, err := s.engine().LoadImage(r.Context(), file)
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "镜像已导入", "output": 输出})
}

// applyImageUpdates 一键拉取所有标记为可更新的镜像。
func (s *Server) applyImageUpdates(w http.ResponseWriter, r *http.Request) {
	updates, _ := s.Store.ImageUpdates()
	var 待更新 []string
	for tag, has := range updates {
		if has {
			待更新 = append(待更新, tag)
		}
	}
	if len(待更新) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"message": "没有需要更新的镜像", "updated": 0})
		return
	}
	结果 := map[string]string{}
	for _, tag := range 待更新 {
		if err := s.engine().PullImage(r.Context(), tag, nil); err != nil {
			结果[tag] = "失败: " + err.Error()
			continue
		}
		结果[tag] = "成功"
		_ = s.Store.SetImageUpdate(tag, false)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": fmt.Sprintf("已处理 %d 个镜像", len(待更新)), "results": 结果,
		"timestamp": time.Now(),
	})
}

// removeImageTag 删除镜像的某个标签(只删 tag 引用,镜像层保留)。
func (s *Server) removeImageTag(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RepoTag string `json:"repoTag"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	tag := strings.TrimSpace(req.RepoTag)
	if tag == "" || tag == "<none>:<none>" {
		writeError(w, http.StatusBadRequest, "标签不合法")
		return
	}
	if err := s.engine().UntagImage(r.Context(), tag); err != nil {
		engineError(w, err)
		return
	}
	_ = s.Store.SetImageUpdate(tag, false)
	writeJSON(w, http.StatusOK, map[string]string{"message": "标签已删除"})
}

// batchRemoveImages 批量删除镜像(逐张,记录失败)。
func (s *Server) batchRemoveImages(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs   []string `json:"ids"`
		Force bool     `json:"force"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	ok, 失败 := 0, []string{}
	for _, id := range req.IDs {
		if err := s.engine().RemoveImage(r.Context(), id, req.Force); err != nil {
			失败 = append(失败, id[:min(12, len(id))]+": "+err.Error())
			continue
		}
		ok++
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "批量删除完成", "ok": ok, "failed": 失败,
	})
}