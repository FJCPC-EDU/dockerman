package docker

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"dockerman/internal/common"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/filters"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/api/types/network"
	"github.com/docker/docker/api/types/volume"
)

// CleanupCategory is a preview row. EstimateBytes stays nil when Docker does
// not report a usable size; Precise is always false because shared image layers
// cannot be summed without double counting.
type CleanupCategory struct {
	Value         string `json:"value"`
	Label         string `json:"label"`
	Default       bool   `json:"default"`
	Candidates    int    `json:"candidates"`
	EstimateBytes *int64 `json:"estimate_bytes"`
	Precise       bool   `json:"precise"`
	Note          string `json:"note"`
}

var cleanupOrder = []string{
	"containers", "dangling_images", "unused_images", "build_cache", "networks", "volumes",
}

var cleanupLabels = map[string]string{
	"containers":      "已停止的容器",
	"dangling_images": "悬空镜像（无标签）",
	"unused_images":   "未被任何容器使用的镜像",
	"build_cache":     "构建缓存",
	"networks":        "未使用的自定义网络",
	"volumes":         "未使用的卷",
}

var cleanupDefaults = map[string]bool{
	"containers": true, "dangling_images": true, "unused_images": true,
	"build_cache": true, "networks": true, "volumes": false,
}

var cleanupNotes = map[string]string{
	"containers":      "仅删除已停止的容器；运行中的容器不受影响",
	"dangling_images": "共享镜像层不可简单相加，回收量为估算",
	"unused_images":   "包含有标签但无容器引用的镜像；共享层不可简单相加",
	"build_cache":     "删除后再次构建会变慢；回收量为估算",
	"networks":        "内置 bridge / host / none 及正在使用的网络不会删除",
	"volumes":         "卷可能包含重要数据；默认不勾选，删除后数据不可恢复",
}

func newCategories() []CleanupCategory {
	out := make([]CleanupCategory, 0, len(cleanupOrder))
	for _, v := range cleanupOrder {
		out = append(out, CleanupCategory{
			Value: v, Label: cleanupLabels[v], Default: cleanupDefaults[v],
			Note: cleanupNotes[v], Precise: false,
		})
	}
	return out
}

func isDangling(img image.Summary) bool {
	return len(img.RepoTags) == 0 || (len(img.RepoTags) == 1 && img.RepoTags[0] == "<none>:<none>")
}

func builtinNetwork(name string) bool {
	switch name {
	case "bridge", "host", "none":
		return true
	}
	return false
}

// CleanupPreview counts real candidates from the Docker daemon. A failing
// probe leaves that category at 0 with an explanatory note instead of a guess.
func (m *Manager) CleanupPreview(ctx context.Context) ([]CleanupCategory, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	cats := newCategories()
	byValue := make(map[string]*CleanupCategory, len(cats))
	for i := range cats {
		byValue[cats[i].Value] = &cats[i]
	}
	probeErr := func(cat, label string, e error, dst *int64) {
		row := byValue[cat]
		row.Note += "；" + label + "读取失败：" + common.Redact(e.Error())
		if dst != nil {
			row.EstimateBytes = nil
		}
	}

	if list, e := c.ContainerList(ctx, container.ListOptions{All: true, Size: true}); e == nil {
		var size int64
		n := 0
		for _, x := range list {
			name := x.ID
			if len(x.Names) > 0 {
				name = strings.TrimPrefix(x.Names[0], "/")
			}
			if m.isProtected(ContainerRow{ID: x.ID, Name: name, Project: x.Labels[labelProject]}) {
				continue
			}
			if x.State == "exited" || x.State == "created" || x.State == "dead" {
				n++
				size += x.SizeRw
			}
		}
		byValue["containers"].Candidates = n
		if n > 0 {
			byValue["containers"].EstimateBytes = &size
		}
	} else {
		probeErr("containers", "容器列表", e, nil)
	}

	if list, e := c.ImageList(ctx, image.ListOptions{All: true, ContainerCount: true}); e == nil {
		var danglingSize, unusedSize int64
		danglingN, unusedN := 0, 0
		for _, x := range list {
			if isDangling(x) {
				danglingN++
				danglingSize += x.Size
			} else if x.Containers == 0 {
				unusedN++
				unusedSize += x.Size
			}
		}
		byValue["dangling_images"].Candidates = danglingN
		if danglingN > 0 {
			byValue["dangling_images"].EstimateBytes = &danglingSize
		}
		byValue["unused_images"].Candidates = unusedN
		if unusedN > 0 {
			byValue["unused_images"].EstimateBytes = &unusedSize
		}
	} else {
		probeErr("dangling_images", "镜像列表", e, nil)
		probeErr("unused_images", "镜像列表", e, nil)
	}

	if du, e := c.DiskUsage(ctx, types.DiskUsageOptions{}); e == nil {
		var size int64
		for _, x := range du.BuildCache {
			if x != nil {
				size += x.Size
			}
		}
		byValue["build_cache"].Candidates = len(du.BuildCache)
		if len(du.BuildCache) > 0 {
			byValue["build_cache"].EstimateBytes = &size
		}
	} else {
		probeErr("build_cache", "磁盘用量", e, nil)
	}

	if list, e := c.NetworkList(ctx, network.ListOptions{}); e == nil {
		n := 0
		for _, x := range list {
			if !builtinNetwork(x.Name) && len(x.Containers) == 0 {
				n++
			}
		}
		byValue["networks"].Candidates = n
	} else {
		probeErr("networks", "网络列表", e, nil)
	}

	if vr, e := c.VolumeList(ctx, volume.ListOptions{}); e == nil {
		usage, err := m.volumeUsage(ctx)
		if err != nil {
			probeErr("volumes", "卷关联容器", err, nil)
			return cats, nil
		}
		var size int64
		n := 0
		known := true
		for _, x := range vr.Volumes {
			if x == nil || len(usage[x.Name]) > 0 {
				continue
			}
			n++
			if x.UsageData == nil || x.UsageData.Size < 0 {
				known = false
			} else {
				size += x.UsageData.Size
			}
		}
		byValue["volumes"].Candidates = n
		if n > 0 && known {
			byValue["volumes"].EstimateBytes = &size
		}
	} else {
		probeErr("volumes", "卷列表", e, nil)
	}

	return cats, nil
}

// CleanupRun executes only the confirmed categories, in a fixed order, with
// explicit prune filters. Volumes are never pruned unless explicitly selected.
func (m *Manager) CleanupRun(ctx context.Context, cats []string, emit func(string)) error {
	c, err := m.raw()
	if err != nil {
		return err
	}
	if updating, err := m.SelfUpdateInProgress(ctx); err != nil {
		return fmt.Errorf("读取更新助手状态失败：%w", err)
	} else if updating {
		return errors.New("dockerman 正在自身更新，请在助手结束后执行清理")
	}
	selected := make(map[string]bool, len(cats))
	for _, v := range cats {
		if _, ok := cleanupLabels[v]; !ok {
			return fmt.Errorf("未知清理类别：%s", v)
		}
		selected[v] = true
	}
	if len(selected) == 0 {
		return errors.New("未选择任何清理类别")
	}
	var errs []error
	for _, cat := range cleanupOrder {
		if !selected[cat] {
			continue
		}
		emit("== 清理类别：" + cleanupLabels[cat] + " ==")
		switch cat {
		case "containers":
			rows, e := m.ListContainers(ctx)
			if e != nil {
				errs = append(errs, e)
				continue
			}
			deleted := 0
			for _, row := range rows {
				if row.Protected || (row.State != "exited" && row.State != "created" && row.State != "dead") {
					continue
				}
				if e := m.ContainerOp(ctx, row.ID, "remove", false); e != nil {
					errs = append(errs, fmt.Errorf("清理容器 %s：%w", row.Name, e))
				} else {
					deleted++
					emit("已删除停止的容器：" + row.Name)
				}
			}
			emit(fmt.Sprintf("已删除 %d 个停止的容器；保留 dockerman、更新助手及其回滚副本", deleted))
		case "dangling_images":
			rep, e := c.ImagesPrune(ctx, filters.NewArgs(filters.Arg("dangling", "true")))
			if e != nil {
				errs = append(errs, fmt.Errorf("清理悬空镜像：%w", e))
				emit("失败：" + common.Redact(e.Error()))
				continue
			}
			emit(fmt.Sprintf("已删除 %d 个悬空镜像，回收约 %d 字节", len(rep.ImagesDeleted), rep.SpaceReclaimed))
		case "unused_images":
			rep, e := c.ImagesPrune(ctx, filters.NewArgs(filters.Arg("dangling", "false")))
			if e != nil {
				errs = append(errs, fmt.Errorf("清理未使用镜像：%w", e))
				emit("失败：" + common.Redact(e.Error()))
				continue
			}
			emit(fmt.Sprintf("已删除 %d 个未使用镜像，回收约 %d 字节", len(rep.ImagesDeleted), rep.SpaceReclaimed))
		case "build_cache":
			rep, e := c.BuildCachePrune(ctx, types.BuildCachePruneOptions{All: true})
			if e != nil {
				errs = append(errs, fmt.Errorf("清理构建缓存：%w", e))
				emit("失败：" + common.Redact(e.Error()))
				continue
			}
			if rep == nil {
				emit("构建缓存清理完成（引擎未返回明细）")
			} else {
				emit(fmt.Sprintf("已删除 %d 条构建缓存，回收约 %d 字节", len(rep.CachesDeleted), rep.SpaceReclaimed))
			}
		case "networks":
			rep, e := c.NetworksPrune(ctx, filters.NewArgs())
			if e != nil {
				errs = append(errs, fmt.Errorf("清理未使用网络：%w", e))
				emit("失败：" + common.Redact(e.Error()))
				continue
			}
			emit(fmt.Sprintf("已删除 %d 个未使用网络", len(rep.NetworksDeleted)))
		case "volumes":
			emit("注意：只删除当前未被任何容器（含已停止容器）挂载的卷，数据不可恢复")
			rep, e := c.VolumesPrune(ctx, filters.NewArgs(filters.Arg("all", "true")))
			if e != nil {
				errs = append(errs, fmt.Errorf("清理未使用卷：%w", e))
				emit("失败：" + common.Redact(e.Error()))
				continue
			}
			emit(fmt.Sprintf("已删除 %d 个卷，回收约 %d 字节", len(rep.VolumesDeleted), rep.SpaceReclaimed))
		}
	}
	return errors.Join(errs...)
}
