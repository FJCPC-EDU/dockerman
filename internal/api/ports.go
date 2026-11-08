package api

import (
	"net/http"
	"sort"
	"strconv"
)

// PortEntry 是一条端口占用记录。
type PortEntry struct {
	Port    string `json:"port"`
	Proto   string `json:"proto"`
	Source  string `json:"source"`
	State   string `json:"state"`
	Service string `json:"service"`
	Detail  string `json:"detail"`
}

// listPorts 汇总端口占用。
// 说明:Docker API 只能读到容器发布的端口映射;宿主机自身的监听端口需要宿主网络命名空间,
// 容器内读不到。所以这里如实标注来源为 Container,不虚构宿主机端口。
func (s *Server) listPorts(w http.ResponseWriter, r *http.Request) {
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	tcp := []PortEntry{}
	udp := []PortEntry{}
	seen := map[string]bool{}

	for _, c := range containers {
		名称 := c.Name()
		for _, p := range c.Ports {
			主机端口 := p.PublicPort
			if 主机端口 == 0 {
				continue
			}
			协议 := p.Type
			if 协议 == "" {
				协议 = "tcp"
			}
			键 := 协议 + ":" + strconv.Itoa(主机端口)
			if seen[键] {
				continue
			}
			seen[键] = true
			项 := PortEntry{
				Port:    strconv.Itoa(主机端口),
				Proto:   协议,
				Source:  "Container",
				State:   "使用中",
				Service: 名称,
				Detail:  "容器内 " + strconv.Itoa(p.PrivatePort) + "/" + 协议,
			}
			if c.State != "running" {
				项.State = "已停止"
			}
			if 协议 == "udp" {
				udp = append(udp, 项)
			} else {
				tcp = append(tcp, 项)
			}
		}
	}

	排序 := func(list []PortEntry) {
		sort.Slice(list, func(i, j int) bool {
			a, _ := strconv.Atoi(list[i].Port)
			b, _ := strconv.Atoi(list[j].Port)
			return a < b
		})
	}
	排序(tcp)
	排序(udp)

	writeJSON(w, http.StatusOK, map[string]any{
		"tcp":   tcp,
		"udp":   udp,
		"scope": "container",
		"note":  "只统计容器发布的端口;宿主机自身的监听端口在容器内不可见",
	})
}