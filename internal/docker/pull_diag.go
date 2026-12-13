package docker

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/docker/docker/api/types/system"
)

// pull_diag.go holds read-only, non-secret diagnostics that let the real machine
// report why a daemon-side image pull fails. Nothing here logs credentials: only
// registry hostnames, whether an HTTP proxy is configured (boolean), and the NAMES
// of custom header keys — never their values, never auth tokens.

func registryMirrorHosts(mirrors []string) []string {
	hosts := make([]string, 0, len(mirrors))
	for _, raw := range mirrors {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		if u, err := parseRegistryURL(raw, true); err == nil && u != nil && u.Host != "" {
			hosts = append(hosts, u.Host)
			continue
		}
		// Fall back to a manual host extraction so a malformed-but-set mirror still shows.
		h := raw
		for _, p := range []string{"https://", "http://"} {
			if strings.HasPrefix(strings.ToLower(h), p) {
				h = h[len(p):]
				break
			}
		}
		if i := strings.IndexAny(h, "/?#"); i >= 0 {
			h = h[:i]
		}
		hosts = append(hosts, h)
	}
	return hosts
}

func hostOnly(address string) string {
	address = strings.TrimSpace(address)
	if address == "" {
		return ""
	}
	for _, p := range []string{"https://", "http://"} {
		if strings.HasPrefix(strings.ToLower(address), p) {
			address = address[len(p):]
			break
		}
	}
	if i := strings.IndexAny(address, "/?#"); i >= 0 {
		address = address[:i]
	}
	return address
}

// daemonPullDiag summarises daemon registry/network facts without leaking secrets.
func daemonPullDiag(info system.Info, mirrors []string) string {
	return fmt.Sprintf(
		"mirrors=%v index=%q arch=%q httpProxy=%t httpsProxy=%t noProxy=%t",
		registryMirrorHosts(mirrors),
		hostOnly(info.IndexServerAddress),
		info.Architecture,
		strings.TrimSpace(info.HTTPProxy) != "",
		strings.TrimSpace(info.HTTPSProxy) != "",
		strings.TrimSpace(info.NoProxy) != "",
	)
}

// dockerConfigDiag reports the STRUCTURE of the CLI credential file the daemon/CLI
// would use: which registry hosts have entries, whether a credsStore is set, and the
// custom header KEY NAMES (e.g. X-Meta-Sign) — never any token, header value, or auth.
func dockerConfigDiag() string {
	path := ""
	if dir := strings.TrimSpace(os.Getenv("DOCKER_CONFIG")); dir != "" {
		path = filepath.Join(dir, "config.json")
	} else if _, err := os.Stat("/run/docker-cli/config.json"); err == nil {
		path = "/run/docker-cli/config.json"
	} else {
		return "unavailable (no DOCKER_CONFIG and /run/docker-cli/config.json missing)"
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return "unreadable (" + errorHost(err.Error()) + path + ")"
	}
	var doc struct {
		Auths       map[string]json.RawMessage `json:"auths"`
		CredsStore  string                     `json:"credsStore"`
		CredHelpers map[string]string          `json:"credHelpers"`
		HttpHeaders map[string][]string        `json:"HttpHeaders"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return "malformed json"
	}
	authHosts := make([]string, 0, len(doc.Auths))
	for host := range doc.Auths {
		authHosts = append(authHosts, hostOnly(host))
	}
	helperHosts := make([]string, 0, len(doc.CredHelpers))
	for host := range doc.CredHelpers {
		helperHosts = append(helperHosts, hostOnly(host))
	}
	headerKeys := make([]string, 0, len(doc.HttpHeaders))
	for key := range doc.HttpHeaders {
		headerKeys = append(headerKeys, key)
	}
	return fmt.Sprintf(
		"auths=%v credsStore=%q credHelpers=%v httpHeaderKeys=%v",
		authHosts, doc.CredsStore, helperHosts, headerKeys,
	)
}

// errorHost extracts just the hostname from the first URL in an error string. The
// host alone is not secret and is what pinpoints whether a pull failed on the mirror
// or on the fallback origin registry.
func errorHost(msg string) string {
	lower := strings.ToLower(msg)
	for _, scheme := range []string{"https://", "http://"} {
		i := strings.Index(lower, scheme)
		if i < 0 {
			continue
		}
		rest := msg[i+len(scheme):]
		if end := strings.IndexAny(rest, "/\"' \t\r\n)"); end >= 0 {
			rest = rest[:end]
		}
		if j := strings.IndexAny(rest, "?#"); j >= 0 {
			rest = rest[:j]
		}
		return rest
	}
	return ""
}
