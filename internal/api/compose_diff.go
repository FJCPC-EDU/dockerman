package api

import (
	"net/http"
	"strings"
)

// DiffLine 是一行变更。
type DiffLine struct {
	Kind string `json:"kind"` // added | removed | context
	Text string `json:"text"`
	Old  int    `json:"old"` // 旧文件行号(0 表示无)
	New  int    `json:"new"` // 新文件行号(0 表示无)
}

// composeDiff 对两份 compose 文本做基于 LCS 的行级 diff(不引入外部依赖)。
func composeDiff(before, after string) map[string]any {
	// 空字符串视为 0 行,避免 Split 产生一个空行被误判为「删除」。
	old := []string{}
	if before != "" { old = strings.Split(before, "\n") }
	newLines := []string{}
	if after != "" { newLines = strings.Split(after, "\n") }
	n, m := len(old), len(newLines)
	// LCS 动态规划
	dp := make([][]int, n+1)
	for i := range dp { dp[i] = make([]int, m+1) }
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if old[i] == newLines[j] { dp[i][j] = dp[i+1][j+1] + 1 } else if dp[i+1][j] >= dp[i][j+1] { dp[i][j] = dp[i+1][j] } else { dp[i][j] = dp[i][j+1] }
		}
	}
	行 := []DiffLine{}
	i, j := 0, 0
	for i < n || j < m {
		if i < n && j < m && old[i] == newLines[j] {
			行 = append(行, DiffLine{"context", old[i], i + 1, j + 1}); i++; j++
		} else if j < m && (i == n || dp[i][j+1] >= dp[i+1][j]) {
			行 = append(行, DiffLine{"added", newLines[j], 0, j + 1}); j++
		} else {
			行 = append(行, DiffLine{"removed", old[i], i + 1, 0}); i++
		}
	}
	added, removed := 0, 0
	for _, l := range 行 {
		if l.Kind == "added" { added++ }
		if l.Kind == "removed" { removed++ }
	}
	return map[string]any{
		"hasChanges": added+removed > 0,
		"added": added, "removed": removed,
		"lines": 行,
		"summary": map[string]int{"total": added + removed, "added": added, "removed": removed},
	}
}

// composeDiffHandler POST /api/compose/diff
func (s *Server) composeDiffHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Before string `json:"before"`
		After  string `json:"after"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, composeDiff(req.Before, req.After))
}