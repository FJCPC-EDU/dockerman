package api

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"dockerman/internal/engine"
	"dockerman/internal/registry"
)

// 镜像更新检测结果
type updateCheckResult struct {
	Checked  int               `json:"checked"`
	Skipped  int               `json:"skipped"`
	Updates  map[string]bool   `json:"updates"`  // repoTag -> 是否可更新
	Failures []updateCheckFail `json:"failures"` // 无法核验的镜像
	Elapsed  string            `json:"elapsed"`
}

type updateCheckFail struct {
	RepoTag string `json:"repoTag"`
	Message string `json:"message"`
}

// checkImageUpdates 逐个 tag 比对远端 digest 与本地 RepoDigests。
// 只做只读查询,不会改动任何镜像。
func (s *Server) checkImageUpdates(w http.ResponseWriter, r *http.Request) {
	结果 := s.runImageUpdateCheck(r.Context())
	if s.Store != nil {
		_ = s.Store.SaveImageUpdates(结果.Updates, time.Now())
		可更新 := 0
		for _, v := range 结果.Updates { if v { 可更新++ } }
		if 可更新 > 0 {
			s.emitNotification("info", "image_update", "发现可更新的镜像",
				fmt.Sprintf("本轮核验 %d 个镜像,发现 %d 个有新版本", 结果.Checked, 可更新))
		}
	}
	writeJSON(w, http.StatusOK, 结果)
}

// runImageUpdateCheck 可被 HTTP 与定时任务共用。
func (s *Server) runImageUpdateCheck(ctx context.Context) updateCheckResult {
	开始 := time.Now()
	images, err := s.engine().ListImages(ctx)
	if err != nil {
		return updateCheckResult{Updates: map[string]bool{}, Failures: []updateCheckFail{{Message: err.Error()}}}
	}

	// 镜像加速地址对 Docker Hub 有效,读一次即可
	mirrors := s.engine().EffectiveMirrors(ctx)
	cli := registry.New(mirrors)
	cli.HTTP.Timeout = 12 * time.Second

	type 任务 struct {
		Tag       string
		RepoDigests []string
	}
	任务表 := []任务{}
	跳过 := 0
	for _, img := range images {
		if len(img.RepoTags) == 0 {
			跳过++
			continue
		}
		for _, tag := range img.RepoTags {
			if tag == "" || tag == "<none>:<none>" {
				跳过++
				continue
			}
			任务表 = append(任务表, 任务{Tag: tag, RepoDigests: img.RepoDigests})
		}
	}

	结果 := updateCheckResult{Updates: map[string]bool{}, Failures: []updateCheckFail{}}
	var mu sync.Mutex
	var wg sync.WaitGroup
	并发 := make(chan struct{}, 5) // 限制并发,避免被镜像站限流

	for _, t := range 任务表 {
		wg.Add(1)
		go func(t 任务) {
			defer wg.Done()
			并发 <- struct{}{}
			defer func() { <-并发 }()

			子ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
			defer cancel()

			digest, err := cli.RemoteDigest(子ctx, t.Tag)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				结果.Failures = append(结果.Failures, updateCheckFail{RepoTag: t.Tag, Message: err.Error()})
				return
			}
			结果.Checked++
			本地有 := false
			for _, rd := range t.RepoDigests {
				if strings.HasSuffix(rd, digest) {
					本地有 = true
					break
				}
			}
			结果.Updates[t.Tag] = !本地有
		}(t)
	}
	wg.Wait()
	结果.Skipped = 跳过
	结果.Elapsed = time.Since(开始).Round(time.Millisecond).String()
	return 结果
}

// imageRepoDigests 返回某个镜像的 RepoDigests。
func imageRepoDigests(images []engine.ImageSummary, id string) []string {
	for _, img := range images {
		if img.ID == id {
			return img.RepoDigests
		}
	}
	return nil
}

// getImageUpdates 返回最近一次检测结果,让页面进入时不必重新扫描。
func (s *Server) getImageUpdates(w http.ResponseWriter, _ *http.Request) {
	updates, at := s.Store.ImageUpdates()
	可更新 := 0
	for _, v := range updates {
		if v {
			可更新++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"updates": updates, "checkedAt": at, "updatable": 可更新,
	})
}

// clearImageUpdate 拉取完成后清掉单个 tag 的可更新标记。
func (s *Server) clearImageUpdate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Tag string `json:"tag"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.SetImageUpdate(req.Tag, false); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "已更新标记"})
}