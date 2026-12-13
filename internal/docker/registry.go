package docker

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"time"

	"dockerman/internal/common"

	"github.com/distribution/reference"
)

const (
	registryBodyLimit = 4 << 20
	registryTimeout   = 30 * time.Second
	ociIndex          = "application/vnd.oci.image.index.v1+json"
	ociManifest       = "application/vnd.oci.image.manifest.v1+json"
	ociConfig         = "application/vnd.oci.image.config.v1+json"
	dockerIndex       = "application/vnd.docker.distribution.manifest.list.v2+json"
	dockerManifest    = "application/vnd.docker.distribution.manifest.v2+json"
	dockerConfig      = "application/vnd.docker.container.image.v1+json"
)

type RegistrySettings struct {
	DockerHubMirrors []string `json:"docker_hub_mirrors"`
	GHCRMirrors      []string `json:"ghcr_mirrors"`
	ProxyURL         string   `json:"proxy_url"`
	NoProxy          string   `json:"no_proxy"`
	UseMirrors       bool     `json:"use_mirrors"`
}

type imageReference struct {
	ref, domain, repository, selector string
	pinned                            bool
}

func normalizeImageReference(raw string) (imageReference, error) {
	if raw == "" || len(raw) > 512 || strings.TrimSpace(raw) != raw || strings.ContainsAny(raw, " \t\r\n\\?#") || strings.Contains(raw, "://") || strings.HasPrefix(raw, "sha256:") {
		return imageReference{}, errors.New("invalid image reference")
	}
	named, err := reference.ParseDockerRef(raw)
	if err != nil {
		return imageReference{}, errors.New("invalid image reference")
	}
	domain := strings.ToLower(reference.Domain(named))
	if domain == "registry-1.docker.io" {
		domain = "docker.io"
	}
	if _, err := parseRegistryURL("https://"+domain, false); err != nil {
		return imageReference{}, errors.New("invalid image registry host or port")
	}
	name := domain + "/" + reference.Path(named)
	if domain == "docker.io" && !strings.Contains(reference.Path(named), "/") {
		name = domain + "/library/" + reference.Path(named)
	}
	r := imageReference{domain: domain, repository: strings.TrimPrefix(name, domain+"/")}
	if digested, ok := named.(reference.Digested); ok {
		r.selector = digested.Digest().String()
		if !validSHA256(r.selector) {
			return imageReference{}, errors.New("image digest must be sha256")
		}
		r.pinned, r.ref = true, name+"@"+r.selector
	} else if tagged, ok := named.(reference.Tagged); ok {
		r.selector, r.ref = tagged.Tag(), name+":"+tagged.Tag()
	} else {
		return imageReference{}, errors.New("image tag is missing")
	}
	return r, nil
}

func validSHA256(value string) bool {
	if len(value) != 71 || !strings.HasPrefix(value, "sha256:") || strings.ToLower(value) != value {
		return false
	}
	_, err := hex.DecodeString(value[7:])
	return err == nil
}

func registryDigest(body []byte) string {
	d := sha256.Sum256(body)
	return "sha256:" + hex.EncodeToString(d[:])
}

func validRegistryHost(host string) bool {
	if _, err := netip.ParseAddr(host); err == nil {
		return !strings.Contains(host, "%")
	}
	host = strings.TrimSuffix(host, ".")
	if host == "" || len(host) > 253 {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if label == "" || len(label) > 63 || label[0] == '-' || label[len(label)-1] == '-' {
			return false
		}
		for _, c := range label {
			if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-') {
				return false
			}
		}
	}
	return true
}

func parseRegistryURL(raw string, proxy bool) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || raw == "" || len(raw) > 2048 || strings.TrimSpace(raw) != raw || strings.ContainsAny(raw, "\r\n\t%") || u.Opaque != "" || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil || u.Fragment != "" || u.RawQuery != "" || u.ForceQuery || !validRegistryHost(u.Hostname()) {
		return nil, errors.New("registry/proxy URL must be an http(s) base URL without credentials, query or fragment")
	}
	if p := u.Port(); p != "" {
		n, err := strconv.Atoi(p)
		if err != nil || n < 1 || n > 65535 {
			return nil, errors.New("invalid registry/proxy port")
		}
	} else if strings.HasSuffix(u.Host, ":") {
		return nil, errors.New("invalid registry/proxy port")
	}
	prefix := strings.Trim(u.Path, "/")
	if proxy && prefix != "" {
		return nil, errors.New("HTTP proxy URL must have a root path")
	}
	if prefix != "" {
		if u.Path != "/"+prefix && u.Path != "/"+prefix+"/" {
			return nil, errors.New("invalid mirror namespace")
		}
		if _, err := reference.WithName(strings.ToLower(u.Host) + "/" + prefix + "/probe"); err != nil {
			return nil, errors.New("invalid mirror namespace")
		}
	}
	u.Host, u.Path, u.RawPath = strings.ToLower(u.Host), "", ""
	if prefix != "" {
		u.Path = "/" + prefix
	}
	return u, nil
}

type noProxyRule struct {
	host           string
	port           string
	ip             netip.Addr
	cidr           netip.Prefix
	subdomainsOnly bool
	all            bool
}

// NO_PROXY accepts comma-separated hosts/domains, optional ports, IPs and CIDRs.
func parseNoProxy(raw string) ([]noProxyRule, error) {
	if len(raw) > 4096 || strings.ContainsAny(raw, "\r\n") {
		return nil, errors.New("invalid NO_PROXY value")
	}
	var rules []noProxyRule
	for _, entry := range strings.Split(raw, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		r := noProxyRule{}
		switch {
		case entry == "*":
			r.all = true
		case strings.Contains(entry, "/"):
			prefix, err := netip.ParsePrefix(entry)
			if err != nil {
				return nil, errors.New("invalid NO_PROXY CIDR")
			}
			r.cidr = prefix.Masked()
		default:
			host := entry
			if ip, err := netip.ParseAddr(host); err == nil {
				r.ip = ip.Unmap()
			} else {
				if h, p, err := net.SplitHostPort(entry); err == nil {
					host, r.port = h, p
					n, err := strconv.Atoi(p)
					if err != nil || n < 1 || n > 65535 {
						return nil, errors.New("invalid NO_PROXY port")
					}
				} else if strings.ContainsAny(entry, ":[]") {
					return nil, errors.New("invalid NO_PROXY host or port")
				}
				if ip, err := netip.ParseAddr(host); err == nil {
					r.ip = ip.Unmap()
				} else {
					r.subdomainsOnly = strings.HasPrefix(host, ".") || strings.HasPrefix(host, "*.")
					host = strings.TrimPrefix(strings.TrimPrefix(host, "*"), ".")
					if !validRegistryHost(host) {
						return nil, errors.New("invalid NO_PROXY domain")
					}
					r.host = strings.ToLower(strings.TrimSuffix(host, "."))
				}
			}
		}
		rules = append(rules, r)
		if len(rules) > 256 {
			return nil, errors.New("too many NO_PROXY entries")
		}
	}
	return rules, nil
}

func bypassRegistryProxy(u *url.URL, rules []noProxyRule) bool {
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	port := u.Port()
	if port == "" {
		port = "80"
		if u.Scheme == "https" {
			port = "443"
		}
	}
	ip, _ := netip.ParseAddr(host)
	ip = ip.Unmap()
	for _, r := range rules {
		if r.port != "" && r.port != port {
			continue
		}
		if r.all || r.ip.IsValid() && r.ip == ip || r.cidr.IsValid() && r.cidr.Contains(ip) || r.host != "" && (host == r.host && !r.subdomainsOnly || strings.HasSuffix(host, "."+r.host)) {
			return true
		}
	}
	return false
}

func normalizeRegistrySettings(in RegistrySettings) (RegistrySettings, error) {
	out := in
	for _, pair := range []struct {
		in  []string
		out *[]string
	}{{in.DockerHubMirrors, &out.DockerHubMirrors}, {in.GHCRMirrors, &out.GHCRMirrors}} {
		if len(pair.in) > 16 {
			return RegistrySettings{}, errors.New("at most 16 mirrors per registry")
		}
		*pair.out = []string{}
		seen := map[string]bool{}
		for _, raw := range pair.in {
			u, err := parseRegistryURL(raw, false)
			if err != nil {
				return RegistrySettings{}, err
			}
			if !seen[u.String()] {
				*pair.out = append(*pair.out, u.String())
				seen[u.String()] = true
			}
		}
	}
	if out.ProxyURL != "" {
		u, err := parseRegistryURL(out.ProxyURL, true)
		if err != nil {
			return RegistrySettings{}, err
		}
		out.ProxyURL = u.String()
	}
	if _, err := parseNoProxy(out.NoProxy); err != nil {
		return RegistrySettings{}, err
	}
	out.NoProxy = strings.TrimSpace(out.NoProxy)
	return out, nil
}

type registryPlatform struct {
	OS           string `json:"os"`
	Architecture string `json:"architecture"`
	Variant      string `json:"variant"`
}

func engineRegistryPlatform(osType, architecture string) (registryPlatform, error) {
	p := registryPlatform{OS: strings.ToLower(osType)}
	arch, variant, _ := strings.Cut(strings.ToLower(architecture), "/")
	p.Architecture, p.Variant = arch, variant
	switch arch {
	case "x86_64", "x86-64":
		p.Architecture = "amd64"
	case "i386", "i686", "x86":
		p.Architecture = "386"
	case "aarch64":
		p.Architecture = "arm64"
	case "armv8l":
		p.Architecture, p.Variant = "arm", "v8"
	case "armv7l", "armhf":
		p.Architecture, p.Variant = "arm", "v7"
	case "armv6l", "armel":
		p.Architecture, p.Variant = "arm", "v6"
	case "amd64", "386", "arm64", "arm", "ppc64", "ppc64le", "s390x", "riscv64", "mips64", "mips64le", "loong64":
	default:
		return registryPlatform{}, errors.New("Docker Engine architecture is unknown")
	}
	if p.OS == "" || p.OS != "linux" && p.OS != "windows" {
		return registryPlatform{}, errors.New("Docker Engine OS is unknown")
	}
	if p.Architecture == "arm64" && p.Variant == "" {
		p.Variant = "v8"
	}
	return p, nil
}

func (p registryPlatform) matches(other registryPlatform) bool {
	if p.OS != other.OS || p.Architecture != other.Architecture {
		return false
	}
	variant := other.Variant
	if other.Architecture == "arm64" && variant == "" {
		variant = "v8"
	}
	return p.Variant == variant
}

func (p registryPlatform) pullPlatform() string {
	value := p.OS + "/" + p.Architecture
	if p.Variant != "" {
		value += "/" + p.Variant
	}
	return value
}

type registryRoute struct {
	base       *url.URL
	repository string
	selector   string
	original   bool
}

func (r registryRoute) pullRef() string {
	separator := ":"
	if strings.HasPrefix(r.selector, "sha256:") {
		separator = "@"
	}
	domain := r.base.Host
	if r.original && domain == "registry-1.docker.io" {
		domain = "docker.io"
	}
	return domain + "/" + r.repository + separator + r.selector
}

func registryRoutes(ref imageReference, settings RegistrySettings) []registryRoute {
	mirrors := []string{}
	if settings.UseMirrors && !ref.pinned {
		switch ref.domain {
		case "docker.io":
			mirrors = settings.DockerHubMirrors
		case "ghcr.io":
			mirrors = settings.GHCRMirrors
		}
	}
	routes := make([]registryRoute, 0, len(mirrors)+1)
	for _, raw := range mirrors {
		u, _ := parseRegistryURL(raw, false) // Settings are validated before becoming visible.
		if u == nil {
			continue
		}
		repo := ref.repository
		if u.Path != "" {
			repo = strings.TrimPrefix(u.Path, "/") + "/" + repo
			u.Path = ""
		}
		routes = append(routes, registryRoute{base: u, repository: repo, selector: ref.selector})
	}
	domain := ref.domain
	if domain == "docker.io" {
		domain = "registry-1.docker.io"
	}
	routes = append(routes, registryRoute{base: &url.URL{Scheme: "https", Host: domain}, repository: ref.repository, selector: ref.selector, original: true})
	return routes
}

type registryClient struct {
	http      *http.Client
	transport *http.Transport
}

func newRegistryClient(settings RegistrySettings) (*registryClient, error) {
	settings, err := normalizeRegistrySettings(settings)
	if err != nil {
		return nil, err
	}
	rules, _ := parseNoProxy(settings.NoProxy)
	var proxy *url.URL
	if settings.ProxyURL != "" {
		proxy, _ = parseRegistryURL(settings.ProxyURL, true)
	}
	transport := &http.Transport{
		Proxy: func(req *http.Request) (*url.URL, error) {
			if proxy == nil || bypassRegistryProxy(req.URL, rules) {
				return nil, nil
			}
			return proxy, nil
		},
		DialContext:         (&net.Dialer{Timeout: registryTimeout, KeepAlive: 30 * time.Second}).DialContext,
		TLSHandshakeTimeout: registryTimeout, ResponseHeaderTimeout: registryTimeout,
		IdleConnTimeout: 30 * time.Second, MaxIdleConns: 16, MaxIdleConnsPerHost: 4,
	}
	c := &registryClient{transport: transport}
	c.http = &http.Client{Transport: transport, Timeout: registryTimeout, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || (req.URL.Scheme != "http" && req.URL.Scheme != "https") || req.URL.User != nil || req.URL.Fragment != "" || !validRegistryHost(req.URL.Hostname()) || len(via) > 0 && via[len(via)-1].URL.Scheme == "https" && req.URL.Scheme != "https" {
			return errors.New("registry redirect rejected")
		}
		// CDN blob redirects are useful, but even a sibling hostname must not inherit a token.
		req.Header.Del("Authorization")
		req.Header.Del("Proxy-Authorization")
		return nil
	}}
	return c, nil
}

type registryDescriptor struct {
	MediaType string           `json:"mediaType"`
	Digest    string           `json:"digest"`
	Size      int64            `json:"size"`
	Platform  registryPlatform `json:"platform"`
}

type registryManifestDocument struct {
	SchemaVersion int                  `json:"schemaVersion"`
	MediaType     string               `json:"mediaType"`
	Config        registryDescriptor   `json:"config"`
	Manifests     []registryDescriptor `json:"manifests"`
}

type registryIdentity struct {
	imageID, manifestDigest string
}

type registrySession struct {
	client             *registryClient
	route              registryRoute
	token              string
	username, password string
}

func sameRegistryOrigin(a, b *url.URL) bool {
	return strings.EqualFold(a.Scheme, b.Scheme) && strings.EqualFold(a.Host, b.Host)
}

func registryReadBody(resp *http.Response) ([]byte, error) {
	defer resp.Body.Close()
	if resp.ContentLength > registryBodyLimit {
		return nil, errors.New("registry response exceeds 4 MiB")
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, registryBodyLimit+1))
	if err != nil {
		return nil, errors.New("registry response could not be read")
	}
	if len(body) > registryBodyLimit {
		return nil, errors.New("registry response exceeds 4 MiB")
	}
	return body, nil
}

func (s *registrySession) get(ctx context.Context, kind, selector string) ([]byte, http.Header, error) {
	if (s.username == "") != (s.password == "") || s.username != "" && (!s.route.original || s.route.base.Scheme != "https") {
		return nil, nil, errors.New("private registry credentials require the original HTTPS registry")
	}
	u := *s.route.base
	u.Path = "/v2/" + s.route.repository + "/" + kind + "/" + selector
	for attempt := 0; attempt < 2; attempt++ {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
		if err != nil {
			return nil, nil, errors.New("invalid registry request")
		}
		req.Header.Set("Accept", ociIndex+", "+dockerIndex+", "+ociManifest+", "+dockerManifest)
		if s.token != "" {
			req.Header.Set("Authorization", "Bearer "+s.token)
		} else if s.username != "" {
			req.SetBasicAuth(s.username, s.password)
		}
		resp, err := s.client.http.Do(req)
		if err != nil {
			if ctx.Err() != nil {
				return nil, nil, ctx.Err()
			}
			return nil, nil, errors.New("registry connection/TLS/timeout error")
		}
		if resp.StatusCode == http.StatusUnauthorized && attempt == 0 && sameRegistryOrigin(resp.Request.URL, &u) {
			challenge := resp.Header.Values("WWW-Authenticate")
			resp.Body.Close()
			token, err := s.bearerToken(ctx, challenge)
			if err != nil {
				return nil, nil, err
			}
			s.token = token
			continue
		}
		if resp.StatusCode != http.StatusOK {
			resp.Body.Close()
			if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
				return nil, nil, errors.New("private registry: authentication denied")
			}
			return nil, nil, fmt.Errorf("registry HTTP %d", resp.StatusCode)
		}
		body, err := registryReadBody(resp)
		return body, resp.Header, err
	}
	return nil, nil, errors.New("private registry: authentication denied")
}

func parseBearerChallenge(headers []string) (map[string]string, error) {
	for _, header := range headers {
		if len(header) > 16384 {
			continue
		}
		header = strings.TrimSpace(header)
		begin, quoted, escaped := -1, false, false
		for i := 0; i < len(header); i++ {
			if escaped {
				escaped = false
				continue
			}
			if header[i] == '\\' && quoted {
				escaped = true
				continue
			}
			if header[i] == '"' {
				quoted = !quoted
				continue
			}
			if !quoted && i+7 <= len(header) && strings.EqualFold(header[i:i+6], "Bearer") && (header[i+6] == ' ' || header[i+6] == '\t') {
				before := strings.TrimSpace(header[:i])
				if before == "" || before[len(before)-1] == ',' {
					begin = i + 7
					break
				}
			}
		}
		if begin < 0 {
			continue
		}
		values := map[string]string{}
		rest := strings.TrimSpace(header[begin:])
		for rest != "" {
			key, value, ok := strings.Cut(rest, "=")
			key = strings.ToLower(strings.TrimSpace(key))
			if !ok || key == "" || strings.ContainsAny(key, " ,\t\r\n") {
				if values["realm"] != "" && strings.HasPrefix(strings.ToLower(rest), "basic ") {
					return values, nil
				}
				return nil, errors.New("invalid registry Bearer challenge")
			}
			if _, duplicate := values[key]; duplicate {
				return nil, errors.New("duplicate registry Bearer challenge parameter")
			}
			value = strings.TrimSpace(value)
			if strings.HasPrefix(value, "\"") {
				var decoded strings.Builder
				closed := false
				for i := 1; i < len(value); i++ {
					if value[i] == '\\' {
						i++
						if i >= len(value) {
							break
						}
					} else if value[i] == '"' {
						rest, closed = strings.TrimSpace(value[i+1:]), true
						break
					}
					decoded.WriteByte(value[i])
				}
				if !closed {
					return nil, errors.New("invalid registry Bearer challenge")
				}
				values[key] = decoded.String()
			} else {
				var found bool
				values[key], rest, found = strings.Cut(value, ",")
				values[key] = strings.TrimSpace(values[key])
				if found {
					rest = "," + rest
				}
			}
			if rest != "" {
				if rest[0] != ',' {
					return nil, errors.New("invalid registry Bearer challenge")
				}
				rest = strings.TrimSpace(rest[1:])
			}
		}
		return values, nil
	}
	return nil, errors.New("private registry: Bearer authentication unavailable")
}

func (s *registrySession) bearerToken(ctx context.Context, headers []string) (string, error) {
	challenge, err := parseBearerChallenge(headers)
	if err != nil {
		return "", err
	}
	u, err := url.Parse(challenge["realm"])
	if err != nil || u == nil || u.Opaque != "" || (u.Scheme != "http" && u.Scheme != "https") || u.User != nil || u.Fragment != "" || !validRegistryHost(u.Hostname()) {
		return "", errors.New("invalid registry token realm")
	}
	// shortcut: private cross-origin auth supports only Docker Hub, add reviewed hosts when another provider requires it.
	if s.username != "" && (!s.route.original || s.route.base.Scheme != "https" || u.Scheme != "https" ||
		(!sameRegistryOrigin(s.route.base, u) && !(s.route.base.Host == "registry-1.docker.io" && u.Host == "auth.docker.io"))) {
		return "", errors.New("private registry token realm is not trusted for credentials")
	}
	scope := "repository:" + s.route.repository + ":pull"
	if challenge["scope"] != "" && challenge["scope"] != scope {
		return "", errors.New("registry token scope does not match repository pull")
	}
	q := u.Query()
	q.Set("scope", scope)
	if service := challenge["service"]; service != "" {
		q.Set("service", service)
	}
	u.RawQuery = q.Encode()
	// Never forward credentials to arbitrary token realms; public checks remain anonymous.
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", errors.New("invalid registry token request")
	}
	if s.username != "" {
		req.SetBasicAuth(s.username, s.password)
	}
	resp, err := s.client.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return "", ctx.Err()
		}
		return "", errors.New("registry token connection/TLS/timeout error")
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return "", errors.New("private registry: token request denied")
	}
	body, err := registryReadBody(resp)
	if err != nil {
		return "", err
	}
	var reply struct {
		Token       string `json:"token"`
		AccessToken string `json:"access_token"`
	}
	if json.Unmarshal(body, &reply) != nil {
		return "", errors.New("invalid registry token response")
	}
	token := reply.Token
	if token == "" {
		token = reply.AccessToken
	}
	if token == "" || len(token) > 16384 || strings.ContainsAny(token, " \r\n\t") {
		return "", errors.New("private registry: token is missing or invalid")
	}
	return token, nil
}

func verifyRegistryDocument(body []byte, headers http.Header, expected string, size int64) (string, error) {
	actual := registryDigest(body)
	if size > 0 && int64(len(body)) != size {
		return "", errors.New("registry descriptor size mismatch")
	}
	if expected != "" && (!validSHA256(expected) || expected != actual) {
		return "", errors.New("registry sha256 descriptor mismatch")
	}
	if header := headers.Get("Docker-Content-Digest"); header != "" {
		if !validSHA256(header) || header != actual {
			return "", errors.New("registry sha256 response mismatch")
		}
	} else if expected == "" {
		return "", errors.New("registry omitted manifest sha256 digest")
	}
	return actual, nil
}

func (s *registrySession) manifest(ctx context.Context, selector string, platform registryPlatform, expected string, size int64, depth int) (registryIdentity, error) {
	if depth > 3 {
		return registryIdentity{}, errors.New("registry manifest index nesting exceeds limit")
	}
	body, headers, err := s.get(ctx, "manifests", selector)
	if err != nil {
		return registryIdentity{}, err
	}
	manifestDigest, err := verifyRegistryDocument(body, headers, expected, size)
	if err != nil {
		return registryIdentity{}, err
	}
	var doc registryManifestDocument
	if json.Unmarshal(body, &doc) != nil {
		return registryIdentity{}, errors.New("invalid registry manifest JSON")
	}
	if doc.SchemaVersion != 2 {
		return registryIdentity{}, errors.New("registry schema1/unknown manifest is not comparable")
	}
	mediaType := doc.MediaType
	headerType, _, _ := mime.ParseMediaType(headers.Get("Content-Type"))
	if mediaType == "" {
		mediaType = headerType
	} else if headerType != "" && headerType != "application/json" && headerType != mediaType {
		return registryIdentity{}, errors.New("registry manifest media type mismatch")
	}
	switch mediaType {
	case ociIndex, dockerIndex:
		var selected *registryDescriptor
		for i := range doc.Manifests {
			d := &doc.Manifests[i]
			if !platform.matches(d.Platform) {
				continue
			}
			if selected != nil && selected.Digest != d.Digest {
				return registryIdentity{}, errors.New("registry has ambiguous manifests for Engine platform")
			}
			selected = d
		}
		if selected == nil {
			return registryIdentity{}, errors.New("registry has no manifest for Docker Engine platform")
		}
		if !validSHA256(selected.Digest) || selected.Size < 1 || selected.Size > registryBodyLimit || (selected.MediaType != ociManifest && selected.MediaType != dockerManifest && selected.MediaType != ociIndex && selected.MediaType != dockerIndex) {
			return registryIdentity{}, errors.New("invalid registry platform descriptor")
		}
		identity, err := s.manifest(ctx, selected.Digest, platform, selected.Digest, selected.Size, depth+1)
		identity.manifestDigest = manifestDigest
		return identity, err
	case ociManifest, dockerManifest:
		d := doc.Config
		if !validSHA256(d.Digest) || d.Size < 1 || d.Size > registryBodyLimit || (d.MediaType != ociConfig && d.MediaType != dockerConfig) {
			return registryIdentity{manifestDigest: manifestDigest}, errors.New("invalid registry config descriptor")
		}
		config, configHeaders, err := s.get(ctx, "blobs", d.Digest)
		if err != nil {
			// The manifest digest is already verified, so keep it as the fallback
			// evidence for a pull even when the config blob cannot be fetched.
			return registryIdentity{manifestDigest: manifestDigest}, err
		}
		if _, err := verifyRegistryDocument(config, configHeaders, d.Digest, d.Size); err != nil {
			return registryIdentity{manifestDigest: manifestDigest}, err
		}
		var actualPlatform registryPlatform
		if json.Unmarshal(config, &actualPlatform) != nil {
			return registryIdentity{manifestDigest: manifestDigest}, errors.New("invalid registry config JSON")
		}
		if depth > 0 && actualPlatform.Architecture == "arm" && actualPlatform.Variant == "" {
			actualPlatform.Variant = platform.Variant // OCI config variant is optional; the selected index descriptor already verified it.
		}
		if !platform.matches(actualPlatform) {
			return registryIdentity{manifestDigest: manifestDigest}, errors.New("registry config platform differs from Docker Engine")
		}
		return registryIdentity{imageID: d.Digest, manifestDigest: manifestDigest}, nil
	default:
		return registryIdentity{}, errors.New("registry manifest media type is unsupported")
	}
}

func (s *registrySession) resolve(ctx context.Context, platform registryPlatform) (registryIdentity, error) {
	ctx, cancel := context.WithTimeout(ctx, registryTimeout)
	defer cancel()
	expected := ""
	if strings.HasPrefix(s.route.selector, "sha256:") {
		expected = s.route.selector
	}
	return s.manifest(ctx, s.route.selector, platform, expected, 0, 0)
}

func (c *registryClient) resolveRoute(ctx context.Context, route registryRoute, platform registryPlatform) (registryIdentity, error) {
	return (&registrySession{client: c, route: route}).resolve(ctx, platform)
}

func (c *registryClient) resolve(ctx context.Context, ref imageReference, settings RegistrySettings, platform registryPlatform) (registryIdentity, error) {
	ctx, cancel := context.WithTimeout(ctx, registryTimeout)
	defer cancel()
	var last error
	for _, route := range registryRoutes(ref, settings) {
		identity, err := c.resolveRoute(ctx, route, platform)
		if err == nil {
			return identity, nil
		}
		last = err
		if ctx.Err() != nil {
			return registryIdentity{}, ctx.Err()
		}
	}
	return registryIdentity{}, last
}

func (c *registryClient) resolveSelfUpdate(ctx context.Context, ref imageReference, settings RegistrySettings, platform registryPlatform, username, password string) (registryIdentity, registryRoute, error) {
	routes := registryRoutes(ref, settings)
	if username != "" || password != "" {
		routes = routes[len(routes)-1:] // Credentials never go to third-party mirrors.
	}
	resolve := func(route registryRoute) (registryIdentity, error) {
		return (&registrySession{client: c, route: route, username: username, password: password}).resolve(ctx, platform)
	}
	origin, originErr := resolve(routes[len(routes)-1])
	if originErr != nil && (username != "" || password != "" || ctx.Err() != nil) {
		return registryIdentity{}, registryRoute{}, originErr
	}
	last := originErr
	for _, route := range routes {
		identity, err := origin, originErr
		if !route.original {
			identity, err = resolve(route)
		}
		if ctx.Err() != nil {
			return registryIdentity{}, registryRoute{}, ctx.Err()
		}
		if err != nil {
			last = err
			continue
		}
		if originErr == nil && identity.imageID != origin.imageID {
			continue
		}
		return identity, route, nil
	}
	return registryIdentity{}, registryRoute{}, last
}

func redactRegistryMessage(value string) string {
	value = common.Redact(value)
	lower := strings.ToLower(value)
	for _, item := range []struct{ needle, text string }{
		{"context deadline exceeded", "连接镜像注册表超时（请检查代理或镜像源）"},
		{"i/o timeout", "连接镜像注册表超时（请检查代理或镜像源）"},
		{"tls handshake timeout", "镜像注册表 TLS 握手超时"},
		{"connection refused", "镜像注册表拒绝连接"},
		{"no such host", "镜像注册表域名解析失败"},
		{"registry connection/tls/timeout error", "镜像注册表连接失败或超时"},
		{"private registry: authentication denied", "私有镜像认证失败"},
	} {
		if strings.Contains(lower, item.needle) {
			return item.text
		}
	}
	for _, prefix := range []string{"http://", "https://", "bearer ", "basic "} {
		for {
			i := strings.Index(strings.ToLower(value), prefix)
			if i < 0 {
				break
			}
			end := i + len(prefix)
			for end < len(value) && !strings.ContainsRune(" \t\r\n\"'<>()", rune(value[end])) {
				end++
			}
			value = value[:i] + "[redacted]" + value[end:]
		}
	}
	value = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return ' '
		}
		return r
	}, value)
	if len(value) > 400 {
		value = value[:400] + "…"
	}
	return value
}
