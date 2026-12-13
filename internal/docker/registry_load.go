package docker

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/docker/docker/client"
	"github.com/google/go-containerregistry/pkg/authn"
	"github.com/google/go-containerregistry/pkg/name"
	v1 "github.com/google/go-containerregistry/pkg/v1"
	"github.com/google/go-containerregistry/pkg/v1/remote"
	"github.com/google/go-containerregistry/pkg/v1/tarball"
)

// isDaemonConnectivityError reports whether a daemon pull error is a network/transport
// failure (the daemon could not reach the registry or mirror at all) rather than a
// registry-side rejection such as an unknown tag or an auth problem. Only connectivity
// failures justify retrying the pull through DockerMan's own network; a rejected pull
// would fail the same way no matter who fetches it.
func isDaemonConnectivityError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	for _, marker := range []string{
		"context deadline exceeded",
		"client.timeout exceeded",
		"i/o timeout",
		"no such host",
		"connection refused",
		"connection reset",
		"tls handshake timeout",
		"dial tcp",
		"network is unreachable",
		"register timeout",
		"temporary failure in name resolution",
	} {
		if strings.Contains(msg, marker) {
			return true
		}
	}
	return false
}

// loadedImage carries the local Docker image ID produced by an ImageLoad plus the
// authoritative remote config and manifest digests read from the downloaded image.
// The digests let callers verify the load even when registry metadata lookups are
// unavailable.
type loadedImage struct {
	ID             string
	ConfigDigest   string
	ManifestDigest string
}

// registryPullAndLoad downloads sourceRef (a fully-qualified tagged reference) using
// DockerMan's own network egress, then streams it into the Docker daemon through the
// Docker Engine ImageLoad API.
//
// It exists for hosts where the daemon cannot reach a registry or mirror on its own
// network (for example Docker Hub pulls that time out inside the daemon while the
// DockerMan process can still resolve and download the same image). Because the image
// bytes are fetched by DockerMan and handed to the daemon as a docker-save tar, the
// daemon never has to contact the registry. The returned string is the local image ID
// produced by the load.
//
// Registry edges occasionally drop a connection mid-transfer (an EOF on the manifest
// fetch or on a layer while streaming the tar), so the whole download+load is retried a
// few times before giving up.
func registryPullAndLoad(ctx context.Context, c *client.Client, transport http.RoundTripper, sourceRef, platform string) (loadedImage, error) {
	tag, err := name.NewTag(sourceRef, name.WithDefaultRegistry("docker.io"))
	if err != nil {
		return loadedImage{}, fmt.Errorf("解析拉取引用失败: %w", err)
	}
	opts := []remote.Option{remote.WithContext(ctx), remote.WithAuth(authn.Anonymous)}
	if transport != nil {
		opts = append(opts, remote.WithTransport(transport))
	}
	if p := strings.TrimSpace(platform); p != "" {
		parts := strings.SplitN(p, "/", 3)
		if len(parts) >= 2 && parts[0] != "" && parts[1] != "" {
			opts = append(opts, remote.WithPlatform(v1.Platform{OS: parts[0], Architecture: parts[1]}))
		}
	}

	const attempts = 3
	var lastErr error
	for attempt := 0; attempt < attempts; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				if lastErr != nil {
					return loadedImage{}, lastErr
				}
				return loadedImage{}, ctx.Err()
			case <-time.After(time.Duration(attempt) * 2 * time.Second):
			}
		}
		loaded, loadErr := registryPullAndLoadOnce(ctx, c, tag, sourceRef, opts)
		if loadErr == nil {
			return loaded, nil
		}
		lastErr = loadErr
	}
	return loadedImage{}, lastErr
}

func registryPullAndLoadOnce(ctx context.Context, c *client.Client, tag name.Tag, sourceRef string, opts []remote.Option) (loadedImage, error) {
	img, err := remote.Image(tag, opts...)
	if err != nil {
		return loadedImage{}, fmt.Errorf("从注册表下载镜像失败: %w", err)
	}
	configDigest, configErr := img.ConfigName()
	manifestDigest, manifestErr := img.Digest()
	if configErr != nil {
		return loadedImage{}, fmt.Errorf("读取镜像配置摘要失败: %w", configErr)
	}
	if manifestErr != nil {
		return loadedImage{}, fmt.Errorf("读取镜像清单摘要失败: %w", manifestErr)
	}
	pr, pw := io.Pipe()
	go func() {
		pw.CloseWithError(tarball.Write(tag, img, pw))
	}()
	resp, err := c.ImageLoad(ctx, pr, true)
	if err != nil {
		pr.CloseWithError(err)
		return loadedImage{}, fmt.Errorf("导入镜像到 daemon 失败: %w", err)
	}
	defer resp.Body.Close()
	if _, err := io.Copy(io.Discard, resp.Body); err != nil {
		return loadedImage{}, fmt.Errorf("读取 daemon 导入响应失败: %w", err)
	}
	inspected, _, err := c.ImageInspectWithRaw(ctx, sourceRef)
	if err != nil {
		return loadedImage{}, fmt.Errorf("导入后校验镜像失败: %w", err)
	}
	return loadedImage{ID: inspected.ID, ConfigDigest: configDigest.String(), ManifestDigest: manifestDigest.String()}, nil
}
