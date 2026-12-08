package api

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"dockerman/internal/mcpmanifest"
)

func TestHandleMCPToolsReturnsManifest(t *testing.T) {
	r := httptest.NewRecorder()
	(&Server{}).handleMCPTools(r, httptest.NewRequest("GET", "/api/mcp/tools", nil))
	if r.Code != 200 {
		t.Fatalf("status = %d, want 200", r.Code)
	}
	var got struct {
		Tools []mcpmanifest.Tool `json:"tools"`
	}
	if err := json.Unmarshal(r.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got.Tools) != 18 {
		t.Fatalf("got %d tools, want 18", len(got.Tools))
	}
	for _, tool := range got.Tools {
		if tool.Name == "" || tool.Description == "" || tool.Example == nil {
			t.Fatalf("invalid manifest entry: %+v", tool)
		}
	}
}
