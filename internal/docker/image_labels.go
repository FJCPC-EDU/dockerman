package docker

import (
	"context"
	"dockerman/internal/common"
)

func (m *Manager) ImageLabels(ctx context.Context, id string) (map[string]string, error) {
	c, err := m.raw()
	if err != nil {
		return nil, err
	}
	image, _, err := c.ImageInspectWithRaw(ctx, id)
	if err != nil {
		return nil, err
	}
	labels := map[string]string{}
	if image.Config != nil {
		for key, value := range image.Config.Labels {
			labels[key] = common.Redact(value)
			if common.Redact(key+"="+value) != key+"="+value {
				labels[key] = "***"
			}
		}
	}
	return labels, nil
}
