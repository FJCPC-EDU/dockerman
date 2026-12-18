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
		return nil, fmt.Errorf("璇诲彇椤圭洰鍘熼暅鍍忓け璐ワ細%w", err)
	}
	ids := []string{}
	seen := map[string]bool{}
	for _, row := range rows {
		if row.ID == "" {
			return nil, fmt.Errorf("Compose 鏈嶅姟鐘舵€佺己灏戝疄闄呭鍣?ID")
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
		emit("鍘熼暅鍍忚韩浠借鍙栧け璐ワ紝鏈璺宠繃鏃ч暅鍍忓洖鏀讹細" + common.Redact(err.Error()))
		previous = nil
	}
	// A forced update must re-check mutable tags, including versions like
	// postgres:16. Keep the old IDs only for post-deployment cleanup.
	if err := s.pullProject(ctx, files, abs, nil, emit); err != nil {
		return err
	}
	if err := s.upPulledProject(ctx, files, abs, emit); err != nil {
		return err
	}
	s.refreshProjectUpdates(ctx, dir, files, abs, emit)
	cleanCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	s.docker.RemoveReplacedImages(cleanCtx, previous, emit)
	return nil
}

// refreshProjectUpdates re-reads the Compose image set and rescans it, so the panel never keeps
// showing an update flag that the deployment just consumed. Ancillary failures only clear the
// cached project images; they never fail a deployment that already succeeded.
func (s *Server) refreshProjectUpdates(ctx context.Context, dir string, files compose.Files, abs string, emit func(string)) {
	s.invalidateProjectImages(dir)
	s.projectRefsMu.RLock()
	version := s.projectRefsVersion
	s.projectRefsMu.RUnlock()
	refs, err := projectImages(ctx, files, abs)
	if err != nil {
		emit("閮ㄧ讲鎴愬姛锛涢噸鏂拌В鏋愰」鐩暅鍍忔湭瀹屾垚锛? + common.Redact(err.Error()))
		return
	}
	s.cacheProjectRefresh(version, dir, refs)
	checkCtx, cancel := context.WithTimeout(ctx, 45*time.Second)
	defer cancel()
	if err := s.updates.RefreshReferences(checkCtx, refs, emit); err != nil {
		// A timed-out scan gate must not expose the previous deployment's update flag.
		s.invalidateProjectImages(dir)
		emit("閮ㄧ讲鎴愬姛锛涢暅鍍忕姸鎬佸鏌ユ湭瀹屾垚锛? + common.Redact(err.Error()))
	}
}
