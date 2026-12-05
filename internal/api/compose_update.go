package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"strings"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/compose"
)

func (s *Server) projectImageIDs(ctx context.Context, files compose.Files, abs string) ([]string, error) {
	text, err := composeCapture(ctx, abs, files.Selected, files.Project, files.Profile, "ps", "--all", "--format", "json")
	if err != nil {
		return nil, err
	}
	var rows []struct{ ID string }
	if strings.HasPrefix(strings.TrimSpace(text), "[") {
		err = json.Unmarshal([]byte(text), &rows)
	} else {
		decoder := json.NewDecoder(strings.NewReader(text))
		for {
			var row struct{ ID string }
			if err = decoder.Decode(&row); err != nil {
				if err == io.EOF {
					err = nil
				}
				break
			}
			rows = append(rows, row)
		}
	}
	if err != nil {
		return nil, fmt.Errorf("读取项目原镜像失败：%w", err)
	}
	ids := []string{}
	seen := map[string]bool{}
	for _, row := range rows {
		if row.ID == "" {
			return nil, fmt.Errorf("Compose 服务状态缺少实际容器 ID")
		}
		detail, err := s.docker.ContainerDetail(ctx, row.ID)
		if err != nil {
			return nil, err
		}
		if !seen[detail.Image] {
			seen[detail.Image] = true
			ids = append(ids, detail.Image)
		}
	}
	return ids, nil
}

func (s *Server) updateProject(ctx context.Context, dir string, files compose.Files, abs string, emit func(string)) error {
	previous, err := s.projectImageIDs(ctx, files, abs)
	if err != nil {
		emit("原镜像身份读取失败，本次跳过旧镜像回收：" + common.Redact(err.Error()))
		previous = nil
	}
	if err := s.pullProject(ctx, files, abs, previous, emit); err != nil {
		return err
	}
	if err := s.upPulledProject(ctx, files, abs, emit); err != nil {
		return err
	}
	// The deployment succeeded; ancillary inspection failures must not masquerade as rollback.
	s.invalidateProjectImages(dir)
	s.projectRefsMu.RLock()
	version := s.projectRefsVersion
	s.projectRefsMu.RUnlock()
	refs, err := projectImages(ctx, files, abs)
	if err != nil {
		emit("更新成功；重新解析项目镜像未完成：" + common.Redact(err.Error()))
	} else {
		s.projectRefsMu.Lock()
		if version == s.projectRefsVersion {
			s.projectRefs[dir] = projectImageRefs{Refs: refs}
		}
		s.projectRefsMu.Unlock()
		checkCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
		if err := s.updates.RefreshReferences(checkCtx, refs, emit); err != nil {
			// A timed-out scan gate must not expose the previous deployment's update flag.
			s.invalidateProjectImages(dir)
			emit("更新成功；镜像状态复查未完成：" + common.Redact(err.Error()))
		}
		cancel()
	}
	cleanCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	s.docker.RemoveReplacedImages(cleanCtx, previous, emit)
	return nil
}
