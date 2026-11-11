//go:build linux

package api

import "syscall"

// hostDiskUsage 读取挂载点所在宿主机磁盘的真实容量(容器内 bind mount 与宿主共享)。
func hostDiskUsage(path string) (total, used uint64, ok bool) {
	if path == "" {
		path = "/"
	}
	var st syscall.Statfs_t
	if err := syscall.Statfs(path, &st); err != nil {
		return 0, 0, false
	}
	total = st.Blocks * uint64(st.Bsize)
	free := st.Bavail * uint64(st.Bsize)
	if total == 0 {
		return 0, 0, false
	}
	return total, total - free, true
}