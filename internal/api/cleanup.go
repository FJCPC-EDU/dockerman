package api

import (
	"net/http"
	"sort"
)

// 注意:Go 的导出规则要求首字母是大写拉丁字母,中文标识符会被视为未导出,
// 序列化结果是空对象。所以结构体字段一律用 ASCII 命名,只让 json tag 用中文含义的键。

// CleanupItem 是一条可清理资源。
type CleanupItem struct {
	Name   string `json:"name"`
	Detail string `json:"detail"`
	Size   int64  `json:"size"`
	Kind   string `json:"kind"`
	Ident  string `json:"ident"`
}

// CleanupGroup 是一类可清理资源。
type CleanupGroup struct {
	Group string        `json:"group"`
	Icon  string        `json:"icon"`
	Risk  string        `json:"risk"`
	Kind  string        `json:"kind"`
	Items []CleanupItem `json:"items"`
	Size  int64         `json:"size"`
}

// cleanupCandidates 汇总当前可清理资源。全部来自引擎实时状态,不做缓存。
func (s *Server) cleanupCandidates(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	c := s.engine()

	containers, _ := c.ListContainers(ctx, true)
	images, _ := c.ListImages(ctx)
	volumes, _ := c.ListVolumes(ctx)
	networks, _ := c.ListNetworks(ctx)

	groups := []CleanupGroup{}

	// 已停止容器
	stopped := CleanupGroup{Group: "已停止容器", Icon: "容器", Risk: "中风险", Kind: "containers", Items: []CleanupItem{}}
	inUse := map[string]bool{}
	for _, ct := range containers {
		inUse[ct.ImageID] = true
		if ct.State == "running" || ct.State == "paused" {
			continue
		}
		stopped.Items = append(stopped.Items, CleanupItem{
			Name: ct.Name(), Detail: ct.Image, Kind: "containers", Ident: ct.ID,
		})
	}
	if len(stopped.Items) > 0 {
		groups = append(groups, stopped)
	}

	// 悬空镜像 / 未使用镜像
	dangling := CleanupGroup{Group: "悬空镜像", Icon: "镜像", Risk: "低风险", Kind: "images", Items: []CleanupItem{}}
	unused := CleanupGroup{Group: "未使用镜像", Icon: "镜像", Risk: "中风险", Kind: "images", Items: []CleanupItem{}}
	for _, img := range images {
		if inUse[img.ID] || img.Containers > 0 {
			continue
		}
		tag := ""
		if len(img.RepoTags) > 0 && img.RepoTags[0] != "<none>:<none>" {
			tag = img.RepoTags[0]
		}
		item := CleanupItem{Name: img.Tag(), Detail: shortID(img.ID), Size: img.Size, Kind: "images", Ident: img.ID}
		if tag == "" {
			dangling.Items = append(dangling.Items, item)
			dangling.Size += img.Size
		} else {
			unused.Items = append(unused.Items, item)
			unused.Size += img.Size
		}
	}
	if len(dangling.Items) > 0 {
		groups = append(groups, dangling)
	}
	if len(unused.Items) > 0 {
		groups = append(groups, unused)
	}

	// 数据卷:引擎不提供引用关系,标为高风险交由用户确认
	vols := CleanupGroup{Group: "数据卷", Icon: "数据卷", Risk: "高风险", Kind: "volumes", Items: []CleanupItem{}}
	for _, v := range volumes {
		vols.Items = append(vols.Items, CleanupItem{Name: v.Name, Detail: v.Driver, Kind: "volumes", Ident: v.Name})
	}
	if len(vols.Items) > 0 {
		groups = append(groups, vols)
	}

	// 未使用网络:无容器连接且非系统网络
	sysNet := map[string]bool{"bridge": true, "host": true, "none": true}
	nets := CleanupGroup{Group: "未使用网络", Icon: "网络", Risk: "低风险", Kind: "networks", Items: []CleanupItem{}}
	for _, n := range networks {
		if sysNet[n.Name] || len(n.Containers) > 0 {
			continue
		}
		nets.Items = append(nets.Items, CleanupItem{Name: n.Name, Detail: n.Driver, Kind: "networks", Ident: n.ID})
	}
	if len(nets.Items) > 0 {
		groups = append(groups, nets)
	}

	// 构建缓存:API 不返回条目明细,清理后由引擎报告释放量
	groups = append(groups, CleanupGroup{
		Group: "构建缓存", Icon: "文件", Risk: "低风险", Kind: "build",
		Items: []CleanupItem{{Name: "Docker 构建缓存", Detail: "调用清理后由引擎报告释放量", Kind: "build", Ident: "build"}},
	})

	sort.SliceStable(groups, func(i, j int) bool { return cleanupOrder(groups[i].Group) < cleanupOrder(groups[j].Group) })

	var total int64
	for _, g := range groups {
		total += g.Size
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups, "totalSize": total})
}

func cleanupOrder(name string) int {
	switch name {
	case "构建缓存":
		return 0
	case "悬空镜像":
		return 1
	case "未使用镜像":
		return 2
	case "已停止容器":
		return 3
	case "未使用网络":
		return 4
	case "数据卷":
		return 5
	}
	return 9
}

func shortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}