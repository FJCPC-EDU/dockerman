package api

import (
	"net"
	"net/http"
	"strings"
)

// lanAddresses 返回面板所在主机的内网 IPv4 地址(排除回环与虚拟网卡)。
// 纯读取,不涉及远程 Docker 主机。
func (s *Server) lanAddresses(w http.ResponseWriter, _ *http.Request) {
	ifaces, err := net.Interfaces()
	地址 := []string{}
	if err == nil {
		seen := map[string]bool{}
		for _, i := range ifaces {
			if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 { continue }
			虚拟 := false
			for _, prefix := range []string{"docker", "veth", "br-", "virbr", "tun", "tap", "tailscale", "wg"} {
				if strings.HasPrefix(i.Name, prefix) { 虚拟 = true; break }
			}
			if 虚拟 { continue }
			addrs, _ := i.Addrs()
			for _, a := range addrs {
				ipnet, ok := a.(*net.IPNet)
				if !ok || ipnet.IP.IsLoopback() { continue }
				ip4 := ipnet.IP.To4()
				if ip4 == nil { continue }
				v := ip4.String()
				if !seen[v] { seen[v] = true; 地址 = append(地址, v) }
			}
		}
	}
	建议 := ""
	if len(地址) > 0 { 建议 = 地址[0] }
	writeJSON(w, http.StatusOK, map[string]any{"addresses": 地址, "suggested": 建议})
}