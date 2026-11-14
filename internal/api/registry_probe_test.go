package api

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRegistryProbeRejectsInvalidDraftWithoutDockerOrStore(t *testing.T) {
	for _, body := range []string{
		`{"config":{},"targets":[{"registry":"docker_hub","url":"file:///etc/passwd"}]}`,
		`{"config":{"proxy_url":"http://name:password@example.test"},"targets":[]}`,
		`{"config":{},"targets":[{"registry":"other","url":"https://example.test"}]}`,
		`{"config":`,
	} {
		w := httptest.NewRecorder()
		(&Server{}).handleRegistryProbe(w, httptest.NewRequest("POST", "/api/docker/settings/test", strings.NewReader(body)))
		if w.Code != 400 {
			t.Fatalf("invalid draft accepted: %d %s", w.Code, w.Body.String())
		}
	}
}
