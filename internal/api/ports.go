package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
)

// ReservedPort 是一条面板内预留端口(不占用真实 socket,仅标记)。
type ReservedPort struct {
	Port       int    `json:"port"`
	Proto      string `json:"proto"`
	ReservedBy string `json:"reservedBy"`
	Note       string `json:"note"`
}

func 读预留(s *Server) []ReservedPort {
	v, _ := s.Store.GetKV("ports.reserved")
	out := []ReservedPort{}
	if v != "" { _ = json.Unmarshal([]byte(v), &out) }
	return out
}

func 写预留(s *Server, list []ReservedPort) error {
	b, _ := json.Marshal(list)
	return s.Store.SetKV("ports.reserved", string(b))
}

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

	// 面板内预留端口:作为额外条目列出,来源 Reserved
	预留 := 读预留(s)
	for _, rp := range 预留 {
		项 := PortEntry{
			Port: strconv.Itoa(rp.Port), Proto: rp.Proto, Source: "Reserved",
			State: "已预留", Service: rp.ReservedBy, Detail: "面板预留" + (func() string { if rp.Note != "" { return " · " + rp.Note }; return "" })(),
		}
		if rp.Proto == "udp" { udp = append(udp, 项) } else { tcp = append(tcp, 项) }
	}
	排序(tcp)
	排序(udp)

	writeJSON(w, http.StatusOK, map[string]any{
		"tcp":   tcp,
		"udp":   udp,
		"scope": "container",
		"note":  "只统计容器发布的端口;宿主机自身的监听端口在容器内不可见",
		"notes": s.Store.PortNotes(),
		"reserved": 预留,
	})
}

// setPortNote 保存单条端口备注。
func (s *Server) setPortNote(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Key  string `json:"key"`
		Note string `json:"note"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Key) == "" {
		writeError(w, http.StatusBadRequest, "缺少端口标识")
		return
	}
	if err := s.Store.SetPortNote(req.Key, req.Note); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "备注已保存", "notes": s.Store.PortNotes()})
}

// allocatePorts 在扫描范围内找出 N 个连续空闲端口并预留(不占用真实 socket)。
func (s *Server) allocatePorts(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Count      int    `json:"count"`
		Proto      string `json:"proto"`
		ReservedBy string `json:"reservedBy"`
		Note       string `json:"note"`
		DryRun     bool   `json:"dryRun"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Count < 1 { req.Count = 1 }
	if req.Count > 50 { req.Count = 50 }
	proto := strings.ToLower(strings.TrimSpace(req.Proto))
	if proto != "udp" { proto = "tcp" }

	// 扫描范围(与端口页一致);分配时避开 1024 以下特权端口
	start, end := 1024, 65535
	if v, ok := s.Store.GetKV("ports.range"); ok && v != "" {
		var rng struct{ Start, End int }
		if json.Unmarshal([]byte(v), &rng) == nil {
			if rng.Start > 0 { start = rng.Start }
			if rng.End > 0 { end = rng.End }
		}
	}
	if start < 1024 { start = 1024 } // 特权端口不参与自动分配
	if end > 65535 { end = 65535 }
	if end < start {
		writeError(w, http.StatusBadRequest, "扫描范围无效")
		return
	}

	// 收集已占用:容器端口 + 已有预留
	占用 := map[int]bool{}
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil { engineError(w, err); return }
	for _, c := range containers {
		for _, p := range c.Ports {
			if p.PublicPort > 0 && strings.EqualFold(p.Type, proto) { 占用[p.PublicPort] = true }
			if p.PublicPort > 0 && p.Type == "" && proto == "tcp" { 占用[p.PublicPort] = true }
		}
	}
	for _, rp := range 读预留(s) {
		if strings.EqualFold(rp.Proto, proto) { 占用[rp.Port] = true }
	}

	// 找连续 req.Count 个空闲
	找到 := []int{}
	for p := start; p <= end && len(找到) < req.Count; p++ {
		if !占用[p] { 找到 = append(找到, p) } else { 找到 = 找到[:0] }
	}
	if len(找到) < req.Count {
		writeError(w, http.StatusConflict, fmt.Sprintf("%d-%d 范围内没有 %d 个连续空闲 %s 端口", start, end, req.Count, proto))
		return
	}
	if req.DryRun {
		writeJSON(w, http.StatusOK, map[string]any{"ports": 找到, "dryRun": true})
		return
	}
	owner := strings.TrimSpace(req.ReservedBy)
	if owner == "" { owner = "deploy" }
	新预留 := 读预留(s)
	for _, p := range 找到 {
		新预留 = append(新预留, ReservedPort{Port: p, Proto: proto, ReservedBy: owner, Note: req.Note})
	}
	if err := 写预留(s, 新预留); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ports": 找到, "message": fmt.Sprintf("已预留 %d 个 %s 端口", len(找到), proto)})
}

// releasePorts 释放预留(按端口列表或按 owner)。
func (s *Server) releasePorts(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Ports      []int  `json:"ports"`
		ReservedBy string `json:"reservedBy"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(req.Ports) == 0 && strings.TrimSpace(req.ReservedBy) == "" {
		writeError(w, http.StatusBadRequest, "必须提供 ports 或 reservedBy")
		return
	}
	byPort := map[int]bool{}
	for _, p := range req.Ports { byPort[p] = true }
	owner := strings.TrimSpace(req.ReservedBy)
	保留 := []ReservedPort{}
	释放数 := 0
	for _, rp := range 读预留(s) {
		if byPort[rp.Port] || (owner != "" && rp.ReservedBy == owner) { 释放数++; continue }
		保留 = append(保留, rp)
	}
	if err := 写预留(s, 保留); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": fmt.Sprintf("已释放 %d 个预留", 释放数)})
}