package docker

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// dockerCLIConfig is the subset of Docker's client config used by the CLI itself.
// HttpHeaders values are strings (not arrays): fnOS stores its mirror credentials
// here, and the Docker CLI forwards them on Engine API requests.
type dockerCLIConfig struct {
	Auths       map[string]json.RawMessage `json:"auths"`
	CredsStore  string                     `json:"credsStore"`
	CredHelpers map[string]string          `json:"credHelpers"`
	HTTPHeaders map[string]string          `json:"HttpHeaders"`
}

func dockerCLIConfigPath() (string, error) {
	if dir := strings.TrimSpace(os.Getenv("DOCKER_CONFIG")); dir != "" {
		return filepath.Join(dir, "config.json"), nil
	}
	const path = "/run/docker-cli/config.json"
	if _, err := os.Stat(path); err == nil {
		return path, nil
	}
	return "", errors.New("no DOCKER_CONFIG and /run/docker-cli/config.json missing")
}

func readDockerCLIConfig() (dockerCLIConfig, error) {
	path, err := dockerCLIConfigPath()
	if err != nil {
		return dockerCLIConfig{}, err
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return dockerCLIConfig{}, err
	}
	return parseDockerCLIConfig(raw)
}

func parseDockerCLIConfig(raw []byte) (dockerCLIConfig, error) {
	var cfg dockerCLIConfig
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return dockerCLIConfig{}, err
	}
	return cfg, nil
}

// dockerCLIHTTPHeaders reproduces the Docker CLI's Engine API behaviour. Values are
// never logged or exposed through diagnostics; they are sent only to the configured
// Docker daemon, exactly as `docker pull` does.
func dockerCLIHTTPHeaders() map[string]string {
	cfg, err := readDockerCLIConfig()
	if err != nil || len(cfg.HTTPHeaders) == 0 {
		return nil
	}
	headers := make(map[string]string, len(cfg.HTTPHeaders))
	for key, value := range cfg.HTTPHeaders {
		key = strings.TrimSpace(key)
		if key == "" || value == "" || strings.ContainsAny(key, "\r\n") || strings.ContainsAny(value, "\r\n") {
			continue
		}
		headers[key] = value
	}
	return headers
}

func dockerCLIHTTPHeaderKeys() []string {
	headers := dockerCLIHTTPHeaders()
	keys := make([]string, 0, len(headers))
	for key := range headers {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}
