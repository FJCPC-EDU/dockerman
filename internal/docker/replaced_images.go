package docker

import (
	"context"
	"fmt"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/client"
	"github.com/docker/docker/errdefs"
)

// Remove only the previous image IDs, never a mutable tag or a global prune.
func (m *Manager) RemoveReplacedImages(ctx context.Context, ids []string, emit func(string)) {
	c, err := m.raw()
	if err != nil {
		emit("旧镜像回收未完成：" + redactErr(err))
		return
	}
	removeReplacedImages(ctx, c, ids, emit)
}

func removeReplacedImages(ctx context.Context, c *client.Client, ids []string, emit func(string)) {
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] || !validSHA256(id) {
			continue
		}
		seen[id] = true
		rows, err := c.ContainerList(ctx, container.ListOptions{All: true})
		if err != nil {
			emit("旧镜像回收未完成，保留原镜像：" + redactErr(err))
			return
		}
		used := false
		for _, row := range rows {
			if row.ImageID == id {
				used = true
				break
			}
		}
		if used {
			emit("旧镜像仍被容器引用，保留：" + id)
			continue
		}
		deleted, err := c.ImageRemove(ctx, id, image.RemoveOptions{Force: false, PruneChildren: false})
		if errdefs.IsNotFound(err) {
			continue
		}
		if err != nil {
			emit("旧镜像回收未完成，更新保持成功：" + redactErr(err))
			continue
		}
		emit(fmt.Sprintf("已回收旧镜像 %s（%d 条删除记录，不清理其他镜像或数据卷）", id, len(deleted)))
	}
}
