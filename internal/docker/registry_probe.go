package docker

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"mime"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"
)

const registryProbeTimeout = 10 * time.Second

type RegistryProbeTarget struct {
	Registry string `json:"registry"`
	URL      string `json:"url"`
}

type RegistryProbeResult struct {
	Registry   string `json:"registry"`
	URL        string `json:"url"`
	Status     string `json:"status"`
	Available  bool   `json:"available"`
	DurationMS int64  `json:"duration_ms"`
	Detail     string `json:"detail"`
}

// ProbeRegistries checks manifest metadata, not daemon pull capability. Duplicate
// normalized targets share one request and retain one result per input, in order.
// Invalid settings/targets fail before network; cancellation returns partial
// ordered results together with ctx.Err().
func ProbeRegistries(ctx context.Context, settings RegistrySettings, targets []RegistryProbeTarget) ([]RegistryProbeResult, error) {
	if ctx == nil {
		return nil, errors.New("registry probe context is required")
	}
	if len(targets) > 64 {
		return nil, errors.New("at most 64 registry probe targets")
	}
	results := make([]RegistryProbeResult, len(targets))
	routes := make([]registryRoute, len(targets))
	aliases := make([]int, len(targets))
	seen := make(map[RegistryProbeTarget]int)
	jobs := make(chan int, len(targets))
	for i, target := range targets {
		repository := ""
		switch target.Registry {
		case "docker_hub":
			repository = "library/alpine"
		case "ghcr":
			repository = "fjcpc-edu/dockerman"
		default:
			return nil, fmt.Errorf("registry probe target %d: registry must be docker_hub or ghcr", i+1)
		}
		u, err := parseRegistryURL(target.URL, false)
		if err != nil {
			return nil, fmt.Errorf("registry probe target %d: %s", i+1, redactRegistryMessage(err.Error()))
		}
		target.URL = u.String()
		results[i] = RegistryProbeResult{Registry: target.Registry, URL: target.URL, Status: "unknown", Detail: "probe not started"}
		if first, ok := seen[target]; ok {
			aliases[i] = first
			continue
		}
		seen[target], aliases[i] = i, i
		if u.Path != "" {
			repository = strings.TrimPrefix(u.Path, "/") + "/" + repository
			u.Path = ""
		}
		routes[i] = registryRoute{base: u, repository: repository, selector: "latest"}
		jobs <- i
	}
	close(jobs)
	client, err := newRegistryClient(settings)
	if err != nil {
		return nil, errors.New(redactRegistryMessage(err.Error()))
	}
	defer client.transport.CloseIdleConnections()
	var workers sync.WaitGroup
	for i := 0; i < min(4, len(seen)); i++ {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for index := range jobs {
				results[index] = probeRegistry(ctx, client, routes[index], results[index])
			}
		}()
	}
	workers.Wait()
	for i, first := range aliases {
		results[i] = results[first]
	}
	return results, ctx.Err()
}

// The shared session deliberately hides transport errors; observe only their
// types/status here to explain failures without retaining headers or remote text.
type registryProbeTransport struct {
	next   http.RoundTripper
	status int
	err    error
}

func (p *registryProbeTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := p.next.RoundTrip(req)
	p.err, p.status = err, 0
	if resp != nil {
		p.status = resp.StatusCode
	}
	return resp, err
}

func probeRegistry(ctx context.Context, client *registryClient, route registryRoute, result RegistryProbeResult) RegistryProbeResult {
	if ctx.Err() != nil {
		result.Status, result.Detail = "unknown", "probe canceled before request"
		return result
	}
	start := time.Now()
	probeCtx, cancel := context.WithTimeout(ctx, registryProbeTimeout)
	defer cancel()
	httpClient := *client.http
	observed := &registryProbeTransport{next: httpClient.Transport}
	httpClient.Transport = observed
	session := registrySession{client: &registryClient{http: &httpClient}, route: route}
	body, headers, err := session.get(probeCtx, "manifests", route.selector)
	if err == nil {
		err = verifyRegistryProbeManifest(body, headers)
	}
	if err == nil {
		result.Status, result.Detail = "available", "public schema2 manifest and sha256 metadata verified (HTTP 200)"
	} else {
		result.Status, result.Detail = registryProbeFailure(ctx, probeCtx, observed, err)
	}
	result.Available = result.Status == "available"
	result.DurationMS = time.Since(start).Milliseconds()
	result.Detail = redactRegistryMessage(result.Detail)
	return result
}

func verifyRegistryProbeManifest(body []byte, headers http.Header) error {
	var doc struct {
		registryManifestDocument
		Layers []registryDescriptor `json:"layers"`
	}
	if json.Unmarshal(body, &doc) != nil {
		return errors.New("invalid registry manifest JSON")
	}
	if doc.SchemaVersion != 2 {
		return errors.New("registry schema1/unknown manifest is not comparable")
	}
	mediaType := doc.MediaType
	headerType, _, err := mime.ParseMediaType(headers.Get("Content-Type"))
	if err != nil && headers.Get("Content-Type") != "" {
		return errors.New("invalid registry manifest Content-Type")
	}
	if mediaType == "" {
		mediaType = headerType
	} else if headerType != "" && headerType != "application/json" && headerType != mediaType {
		return errors.New("registry manifest media type mismatch")
	}
	switch mediaType {
	case ociIndex, dockerIndex:
		if len(doc.Manifests) == 0 {
			return errors.New("registry manifest index is empty")
		}
		for _, d := range doc.Manifests {
			if !validSHA256(d.Digest) || d.Size < 1 || d.Size > registryBodyLimit || (d.MediaType != ociManifest && d.MediaType != dockerManifest && d.MediaType != ociIndex && d.MediaType != dockerIndex) {
				return errors.New("invalid registry platform descriptor")
			}
		}
	case ociManifest, dockerManifest:
		d := doc.Config
		if !validSHA256(d.Digest) || d.Size < 1 || d.Size > registryBodyLimit || (d.MediaType != ociConfig && d.MediaType != dockerConfig) {
			return errors.New("invalid registry config descriptor")
		}
		if doc.Layers == nil {
			return errors.New("registry manifest layers are missing")
		}
		for _, layer := range doc.Layers {
			layerType, _, mediaErr := mime.ParseMediaType(layer.MediaType)
			if !validSHA256(layer.Digest) || layer.Size < 0 || mediaErr != nil || !strings.Contains(layerType, "/") {
				return errors.New("invalid registry layer descriptor")
			}
		}
	default:
		return errors.New("registry manifest media type is unsupported")
	}
	_, err = verifyRegistryDocument(body, headers, "", 0)
	return err
}

func registryProbeFailure(parent, probe context.Context, observed *registryProbeTransport, err error) (string, string) {
	if parent.Err() != nil {
		return "unknown", "probe canceled: " + parent.Err().Error()
	}
	var dns *net.DNSError
	var certificate *tls.CertificateVerificationError
	var record tls.RecordHeaderError
	var timeout net.Error
	switch {
	case probe.Err() != nil || errors.As(observed.err, &timeout) && timeout.Timeout():
		return "unavailable", "registry request timed out"
	case errors.As(observed.err, &dns):
		return "unavailable", "registry DNS lookup failed"
	case errors.As(observed.err, &certificate), errors.As(observed.err, &record):
		return "unavailable", "registry TLS verification/handshake failed"
	case observed.err != nil:
		return "unavailable", "registry connection/TLS error"
	case observed.status == http.StatusTooManyRequests:
		return "unknown", "registry HTTP 429: rate limited"
	case observed.status == http.StatusUnauthorized || observed.status == http.StatusForbidden:
		return "auth_required", fmt.Sprintf("registry HTTP %d: anonymous authentication denied or unavailable", observed.status)
	case observed.status == http.StatusNotFound:
		return "unavailable", "registry HTTP 404: public manifest or token endpoint not found"
	case observed.status >= 500:
		return "unavailable", fmt.Sprintf("registry HTTP %d: remote service error", observed.status)
	case observed.status != http.StatusOK && observed.status != 0:
		return "unknown", fmt.Sprintf("registry HTTP %d: unexpected response", observed.status)
	case strings.HasPrefix(err.Error(), "private registry:"):
		return "auth_required", err.Error()
	case err.Error() == "registry omitted manifest sha256 digest", err.Error() == "registry schema1/unknown manifest is not comparable", err.Error() == "registry manifest media type is unsupported":
		return "unknown", err.Error()
	default:
		return "unavailable", err.Error()
	}
}
