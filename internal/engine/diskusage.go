package engine

import (
	"context"
	"net/http"
)

// DiskUsage 是 Docker 存储占用概览(/system/df)。
type DiskUsage struct {
	LayersSize     int64
	ImagesSize     int64
	ContainersSize int64
	VolumesSize    int64
	BuildCacheSize int64
	ImagesCount    int
	ContainersCount int
	VolumesCount   int
	BuildCacheCount int
}

// SystemDF 读取 Docker 磁盘占用明细并汇总。
func (c *Client) SystemDF(ctx context.Context) (DiskUsage, error) {
	var raw struct {
		LayersSize int64 `json:"LayersSize"`
		Images     []struct {
			Size        int64 `json:"Size"`
			SharedSize  int64 `json:"SharedSize"`
		} `json:"Images"`
		Containers []struct {
			SizeRw int64 `json:"SizeRw"`
		} `json:"Containers"`
		Volumes []struct {
			UsageData struct {
				Size int64 `json:"Size"`
			} `json:"UsageData"`
		} `json:"Volumes"`
		BuildCache []struct {
			Size int64 `json:"Size"`
		} `json:"BuildCache"`
	}
	if err := c.Do(ctx, http.MethodGet, "/system/df", nil, &raw); err != nil {
		return DiskUsage{}, err
	}
	out := DiskUsage{LayersSize: raw.LayersSize}
	for _, i := range raw.Images {
		if i.Size > 0 { out.ImagesSize += i.Size }
	}
	for _, ct := range raw.Containers {
		if ct.SizeRw > 0 { out.ContainersSize += ct.SizeRw }
	}
	out.ContainersCount = len(raw.Containers)
	for _, v := range raw.Volumes {
		if v.UsageData.Size > 0 { out.VolumesSize += v.UsageData.Size }
	}
	out.VolumesCount = len(raw.Volumes)
	out.ImagesCount = len(raw.Images)
	for _, b := range raw.BuildCache {
		if b.Size > 0 { out.BuildCacheSize += b.Size }
	}
	out.BuildCacheCount = len(raw.BuildCache)
	return out, nil
}