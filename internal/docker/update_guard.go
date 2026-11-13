package docker

import (
	"context"
	"errors"
	"github.com/docker/docker/errdefs"
)

func (m *Manager) SelfUpdateInProgress(ctx context.Context) (bool, error) {
	c, err := m.raw()
	if err != nil {
		return false, err
	}
	j, err := c.ContainerInspect(ctx, selfUpdateHelperName)
	if errdefs.IsNotFound(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !ownedSelfUpdateHelper(j) {
		return false, nil
	}
	if j.State == nil {
		return false, errors.New("更新助手的状态未取得")
	}
	return j.State.Status != "exited" && j.State.Status != "dead", nil
}
