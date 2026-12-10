package api

import (
	"dockerman/internal/tasks"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestComposeConfigWritesShareDeploymentLock(t *testing.T) {
	s := &Server{tasks: tasks.New(nil, nil, nil)}
	defer s.tasks.Stop()
	for _, tc := range []struct {
		name, body string
		handler    http.HandlerFunc
	}{
		{"save", `{"name":"compose.yaml","content":"services: {}"}`, s.handleFilePut},
		{"restore", `{"backup":".dockerman-backups/proj/compose.yaml.20261210-120000.000.bak"}`, s.handleRestore},
		{"configure", `{}`, s.handleConfigure},
	} {
		t.Run(tc.name, func(t *testing.T) {
			key := tasks.LockKey("compose_update", "proj")
			if !s.tasks.TryLock(key) {
				t.Fatal("lock unavailable")
			}
			defer s.tasks.Unlock(key)
			r := httptest.NewRequest("POST", "/", strings.NewReader(tc.body))
			r.SetPathValue("dir", "proj")
			w := httptest.NewRecorder()
			tc.handler(w, r)
			if w.Code != http.StatusConflict {
				t.Fatalf("got %d, want 409", w.Code)
			}
			if s.tasks.TryLock(key) {
				t.Fatal("handler released another operation's lock")
			}
		})
	}
}
