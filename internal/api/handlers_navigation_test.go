package api

import "testing"

func TestValidateNavigation(t *testing.T) {
	cfg := navigationConfig{
		Overrides: map[string]navigationOverride{
			"web": {Path: "admin", Title: "后台"},
		},
		Custom: []navigationEntry{{ID: "nas", Title: "NAS", URL: "http://192.0.2.10:5000", Icon: ""}},
	}
	if err := validateNavigation(&cfg); err != nil {
		t.Fatalf("valid config rejected: %v", err)
	}
	if got := cfg.Overrides["web"].Path; got != "/admin" {
		t.Fatalf("path normalized to %q, want /admin", got)
	}
}

func TestValidateNavigationRejects(t *testing.T) {
	cases := []navigationConfig{
		{Custom: []navigationEntry{{ID: "x", Title: "X", URL: "ftp://example.test"}}},
		{Custom: []navigationEntry{{ID: "x", Title: "X", URL: "http://example.test"}, {ID: "x", Title: "Y", URL: "http://example.test"}}},
		{Custom: []navigationEntry{{ID: "", Title: "X", URL: "http://example.test"}}},
		{Custom: []navigationEntry{{ID: "x", Title: "X", URL: "http://example.test", Icon: "javascript:alert(1)"}}},
		{Overrides: map[string]navigationOverride{"web": {Icon: "data:text/html,x"}}},
		{Overrides: map[string]navigationOverride{"web": {Path: "/" + string(make([]byte, 600))}}},
		{Overrides: map[string]navigationOverride{"web": {HostPort: 70000}}},
	}
	for i, cfg := range cases {
		if err := validateNavigation(&cfg); err == nil {
			t.Fatalf("case %d: invalid config accepted", i)
		}
	}
}
