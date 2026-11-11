//go:build !linux

package api

// 非 Linux 本机(Windows 开发机)没有 syscall.Statfs_t,磁盘真实容量走 Docker df 兜底。
func hostDiskUsage(path string) (total, used uint64, ok bool) {
	return 0, 0, false
}