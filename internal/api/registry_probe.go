package api

import (
	"context"
	"net/http"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/docker"
)

func (s *Server) handleRegistryProbe(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Config  docker.RegistrySettings      `json:"config"`
		Targets []docker.RegistryProbeTarget `json:"targets"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	results, err := docker.ProbeRegistries(ctx, in.Config, in.Targets)
	if err != nil && results == nil {
		fail(w, http.StatusBadRequest, common.Redact(err.Error()))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"results": results})
}
