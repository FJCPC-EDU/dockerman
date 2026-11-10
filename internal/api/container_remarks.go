package api

import (
	"encoding/json"
	"net/http"
	"regexp"
	"strings"
)

var 容器名合法 = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]*$`)

// listContainerRemarks 返回所有容器备注(按容器名)。
func (s *Server) listContainerRemarks(w http.ResponseWriter, _ *http.Request) {
	v, _ := s.Store.GetKV("container.remarks")
	out := map[string]string{}
	if v != "" { _ = json.Unmarshal([]byte(v), &out) }
	writeJSON(w, http.StatusOK, out)
}

// updateContainerRemark 保存/清除单个容器备注。
func (s *Server) updateContainerRemark(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(r.PathValue("name"))
	if name == "" || !容器名合法.MatchString(name) {
		writeError(w, http.StatusBadRequest, "容器名不合法:仅支持字母/数字,可包含 _ . -")
		return
	}
	var req struct {
		Remark string `json:"remark"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	备注 := strings.TrimSpace(req.Remark)
	if len([]rune(备注)) > 128 {
		writeError(w, http.StatusBadRequest, "备注不能超过 128 个字符")
		return
	}
	v, _ := s.Store.GetKV("container.remarks")
	all := map[string]string{}
	if v != "" { _ = json.Unmarshal([]byte(v), &all) }
	if 备注 == "" { delete(all, name) } else { all[name] = 备注 }
	b, _ := json.Marshal(all)
	if err := s.Store.SetKV("container.remarks", string(b)); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": name, "remark": 备注})
}