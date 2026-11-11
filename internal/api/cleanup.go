package api

import (
	"net/http"
	"sort"
	"time"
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
	Group           string        `json:"group"`
	Icon            string        `json:"icon"`
	Risk            string        `json:"risk"`
	Kind            string        `json:"kind"`
	Items           []CleanupItem `json:"items"`
	Size            int64         `json:"size"`
	Recommendation  string        `json:"recommendation"` // clean | optional | keep
	Reason          string        `json:"reason"`
	DefaultSelected bool          `json:"defaultSelected"`
}

// 分类定义,对齐原项目 pkg/cleanup/evaluator.go
type 分组定义 struct {
	Group, Icon, Risk, Kind, Recommendation, Reason string
	DefaultSelected                                  bool
}

var 清理分组定义 = []分组定义{
	{"构建缓存", "文件", "低风险", "build", "clean", "用于加速再次构建,需要时可重新生成", true},
	{"悬空镜像", "镜像", "低风险", "images", "clean", "无标签且未被容器引用,通常可清理", true},
	{"未使用镜像", "镜像", "中风险", "images", "optional", "可能用于版本回滚或后续启动,按需清理", false},
	{"未使用数据卷", "数据卷", "高风险", "volumes", "optional", "未被容器引用,是否保留取决于其中的数据", false},
	{"已停止容器", "容器", "中风险", "containers", "keep", "保留了容器配置和可写层,可能仍需再次启动", false},
	{"未使用网络", "网络", "低风险", "networks", "keep", "占用空间很少,可能供后续容器或编排项目复用", false},
}

func 分组属性(name string) 分组定义 {
	for _, d := range 清理分组定义 {
		if d.Group == name {
			return d
		}
	}
	return 分组定义{Group: name, Recommendation: "optional"}
}

func 新分组(name string) CleanupGroup {
	d := 分组属性(name)
	return CleanupGroup{
		Group: name, Icon: d.Icon, Risk: d.Risk, Kind: d.Kind,
		Items: []CleanupItem{}, Recommendation: d.Recommendation,
		Reason: d.Reason, DefaultSelected: d.DefaultSelected,
	}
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
	stopped := 新分组("已停止容器")
	inUse := map[string]bool{}
	// 找出被容器挂载的卷名,避免把仍在用的卷列进候选
	usedVolumes := map[string]bool{}
	for _, ct := range containers {
		inUse[ct.ImageID] = true
		for _, m := range ct.Mounts {
			if m.Name != "" {
				usedVolumes[m.Name] = true
			}
		}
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
	dangling := 新分组("悬空镜像")
	unused := 新分组("未使用镜像")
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

	// 未使用数据卷:排除仍被容器挂载的卷,标为高风险交由用户确认
	vols := 新分组("未使用数据卷")
	for _, v := range volumes {
		if usedVolumes[v.Name] {
			continue
		}
		vols.Items = append(vols.Items, CleanupItem{Name: v.Name, Detail: v.Driver, Kind: "volumes", Ident: v.Name})
	}
	if len(vols.Items) > 0 {
		groups = append(groups, vols)
	}

	// 未使用网络:无容器连接且非系统网络
	sysNet := map[string]bool{"bridge": true, "host": true, "none": true}
	nets := 新分组("未使用网络")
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
	build := 新分组("构建缓存")
	build.Items = []CleanupItem{{Name: "Docker 构建缓存", Detail: "调用清理后由引擎报告释放量", Kind: "build", Ident: "build"}}
	groups = append(groups, build)

	sort.SliceStable(groups, func(i, j int) bool { return cleanupOrder(groups[i].Group) < cleanupOrder(groups[j].Group) })

	var total int64
	for _, g := range groups {
		total += g.Size
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"groups": groups, "totalSize": total,
		"evaluatedAt": time.Now().Format(time.RFC3339),
	})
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
	case "未使用数据卷":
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