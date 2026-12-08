package api

import (
	"net/http"
	"strings"

	"dockerman/internal/mcpmanifest"
)

func (s *Server) handleMCPSettings(w http.ResponseWriter, r *http.Request) {
	v, err := s.db.Setting(r.Context(), "mcp.enabled")
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	enabled := v == "" || strings.EqualFold(v, "true")
	writeJSON(w, http.StatusOK, map[string]any{"enabled": enabled})
}

func (s *Server) handleMCPTools(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"tools": mcpmanifest.Tools()})
}

func (s *Server) handleMCPSettingsPut(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Enabled bool `json:"enabled"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	v := "false"
	if in.Enabled {
		v = "true"
	}
	if err := s.db.SetSetting(r.Context(), "mcp.enabled", v); err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "mcp.settings", v, "success")
	writeJSON(w, http.StatusOK, map[string]any{"enabled": in.Enabled})
}
