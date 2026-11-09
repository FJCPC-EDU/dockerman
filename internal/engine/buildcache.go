package engine

import (
	"context"
	"net/http"
)

// BuildCacheEntry 是 Docker 构建缓存的一条记录(/system/df 的 BuildCache 项)。
type BuildCacheEntry struct {
	ID          string `json:"ID"`
	Type        string `json:"Type"`
	Description string `json:"Description"`
	Size        int64  `json:"Size"`
	InUse       bool   `json:"InUse"`
	Shared      bool   `json:"Shared"`
	UsageCount  int    `json:"UsageCount"`
	CreatedAt   string `json:"CreatedAt"`
	LastUsedAt  string `json:"LastUsedAt"`
	Parents     []string `json:"Parents"`
}

// BuildCache 返回构建缓存明细。
func (c *Client) BuildCache(ctx context.Context) ([]BuildCacheEntry, int64, error) {
	var out struct {
		BuildCache []BuildCacheEntry `json:"BuildCache"`
	}
	if err := c.Do(ctx, http.MethodGet, "/system/df", nil, &out); err != nil {
		return nil, 0, err
	}
	var total int64
	for _, e := range out.BuildCache {
		if e.Size > 0 { total += e.Size }
	}
	return out.BuildCache, total, nil
}