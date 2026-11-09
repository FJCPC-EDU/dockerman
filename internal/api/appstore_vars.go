package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

// TemplateVar 是模板 schema 里的一个可配置变量。
type TemplateVar struct {
	InputID     string `json:"inputId"`
	Name        string `json:"name"`
	Label       string `json:"label"`
	Description string `json:"description"`
	Type        string `json:"type"` // port | path | string | secret
	Default     string `json:"default"`
	Category    string `json:"category"`
	ServiceName string `json:"serviceName"`
	ParamType   string `json:"paramType"`
}

// getAppStoreVars 返回模板的变量表单(基础在前,高级在后)。
func (s *Server) getAppStoreVars(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	d, base, err := 取模板索引()
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	var 目标 *AppTemplate
	for i := range d.Templates {
		if fmt.Sprint(d.Templates[i].ID) == id || d.Templates[i].Name == id {
			目标 = &d.Templates[i]
			break
		}
	}
	if 目标 == nil {
		writeError(w, http.StatusNotFound, "模板不存在")
		return
	}
	file := 目标.File
	if file == "" {
		file = fmt.Sprintf("templates/%s.json", 目标.Name)
	}
	body, _, err := 取远端("/" + strings.TrimPrefix(file, "/"))
	if err != nil {
		writeError(w, http.StatusBadGateway, "获取模板详情失败: "+err.Error())
		return
	}
	var 详情 struct {
		Compose string        `json:"compose"`
		Dotenv  string        `json:"dotenv"`
		Schema  []TemplateVar `json:"schema"`
	}
	if err := json.Unmarshal(body, &详情); err != nil {
		writeError(w, http.StatusBadGateway, "解析模板失败: "+err.Error())
		return
	}

	// compose 里的 ${VAR:-默认} 插值也作为变量
	插值 := regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}`)
	已见 := map[string]bool{}
	for _, v := range 详情.Schema {
		已见[v.Name] = true
	}
	for _, m := range 插值.FindAllStringSubmatch(详情.Compose, -1) {
		if 已见[m[1]] {
			continue
		}
		已见[m[1]] = true
		详情.Schema = append(详情.Schema, TemplateVar{
			Name: m[1], Label: m[1], Type: "string", Default: m[2], Category: "basic",
		})
	}

	// 基础在前
	基础 := []TemplateVar{}
	高级 := []TemplateVar{}
	for _, v := range 详情.Schema {
		if v.Label == "" {
			v.Label = v.Name
		}
		if v.Category == "advanced" {
			高级 = append(高级, v)
		} else {
			基础 = append(基础, v)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"source": base, "name": 目标.Name,
		"compose": 详情.Compose, "dotenv": 详情.Dotenv,
		"basic": 基础, "advanced": 高级,
	})
}

// renderAppStore 把表单值写回 compose,生成最终可部署的配置。
func (s *Server) renderAppStore(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Compose string            `json:"compose"`
		Dotenv  string            `json:"dotenv"`
		Values  map[string]string `json:"values"`
		Vars    []TemplateVar     `json:"vars"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	结果 := req.Compose
	for _, v := range req.Vars {
		val, ok := req.Values[v.Name]
		if !ok || val == v.Default || v.Default == "" {
			continue
		}
		switch v.Type {
		case "port", "path":
			// 端口/路径在 compose 里以引号或直接出现,只替换该默认值第一次出现
			结果 = strings.Replace(结果, v.Default, val, 1)
		default:
			// 环境变量:KEY=默认值 → KEY=新值
			old := v.Name + "=" + v.Default
			new := v.Name + "=" + val
			if strings.Contains(结果, old) {
				结果 = strings.Replace(结果, old, new, 1)
			} else {
				结果 = strings.Replace(结果, v.Default, val, 1)
			}
		}
	}
	// dotenv 里的变量
	dotenv := req.Dotenv
	for k, v := range req.Values {
		dotenv = regexp.MustCompile(`(?m)^`+regexp.QuoteMeta(k)+`=.*$`).ReplaceAllString(dotenv, k+"="+v)
	}
	// 清掉未解析的 ${VAR:-默认} 为默认值
	结果 = regexp.MustCompile(`\$\{[A-Za-z_][A-Za-z0-9_]*(?::-([^}]*))?\}`).ReplaceAllString(结果, "$1")
	writeJSON(w, http.StatusOK, map[string]string{"compose": 结果, "dotenv": dotenv})
}