// Package registry 通过 Registry v2 API 查询镜像在远端的最新 digest,
// 用于判断本地镜像是否可更新。只用标准库。
package registry

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// 清单的 Accept 头,覆盖 OCI 与 Docker v2 的各种形态
var 清单类型 = []string{
	"application/vnd.oci.image.index.v1+json",
	"application/vnd.docker.distribution.manifest.list.v2+json",
	"application/vnd.oci.image.manifest.v1+json",
	"application/vnd.docker.distribution.manifest.v2+json",
	"application/vnd.docker.distribution.manifest.v1+prettyjws",
}

// Reference 是解析后的镜像引用。
type Reference struct {
	Registry  string // 例如 registry-1.docker.io
	Repo      string // 例如 library/nginx
	Tag       string // 例如 latest
	Original  string
}

// Parse 解析 docker 镜像引用。
func Parse(ref string) (Reference, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return Reference{}, fmt.Errorf("镜像名不能为空")
	}
	if strings.Contains(ref, "@") {
		return Reference{}, fmt.Errorf("不支持 digest 形式的引用: %s", ref)
	}
	out := Reference{Original: ref}

	// 拆出 tag:最后一个冒号之后且不含 '/'
	名 := ref
	out.Tag = "latest"
	if i := strings.LastIndex(ref, ":"); i > strings.LastIndex(ref, "/") {
		out.Tag = ref[i+1:]
		名 = ref[:i]
	}

	// 拆出 registry:第一段含 '.' 或 ':' 或为 localhost
	段 := strings.Split(名, "/")
	if len(段) > 1 && (strings.ContainsAny(段[0], ".:") || 段[0] == "localhost") {
		out.Registry = 段[0]
		out.Repo = strings.Join(段[1:], "/")
	} else {
		out.Registry = "registry-1.docker.io"
		out.Repo = 名
	}
	if out.Registry == "docker.io" || out.Registry == "index.docker.io" {
		out.Registry = "registry-1.docker.io"
	}
	// Docker Hub 官方镜像要补 library/
	if out.Registry == "registry-1.docker.io" && !strings.Contains(out.Repo, "/") {
		out.Repo = "library/" + out.Repo
	}
	if out.Repo == "" {
		return Reference{}, fmt.Errorf("镜像名不合法: %s", ref)
	}
	return out, nil
}

// String 还原可读引用。
func (r Reference) String() string {
	主机 := r.Registry
	if 主机 == "registry-1.docker.io" {
		主机 = "docker.io"
	}
	if 主机 == "docker.io" && strings.HasPrefix(r.Repo, "library/") {
		return strings.TrimPrefix(r.Repo, "library/") + ":" + r.Tag
	}
	return 主机 + "/" + r.Repo + ":" + r.Tag
}

// Client 查询远端 digest。
type Client struct {
	HTTP   *http.Client
	mu     sync.Mutex
	tokens map[string]string // key = registry|repo
	// Mirrors 是 daemon.json 里的 registry-mirrors,仅对 Docker Hub 生效
	Mirrors []string
}

// New 创建客户端。
func New(mirrors []string) *Client {
	return &Client{
		HTTP:    &http.Client{Timeout: 20 * time.Second},
		tokens:  map[string]string{},
		Mirrors: mirrors,
	}
}

// 公共 Docker Hub 镜像站。当 daemon 里没配、或配的站不可用时按序兜底,
// 只用于 Docker Hub 官方仓库(其他 registry 不会被这些站代理)。
var 公共Hub镜像 = []string{
	"docker.1panel.live",
	"docker.m.daocloud.io",
	"docker.1ms.run",
}

// RemoteDigest 返回远端清单的 digest。
func (c *Client) RemoteDigest(ctx context.Context, ref string) (string, error) {
	r, err := Parse(ref)
	if err != nil {
		return "", err
	}
	候选 := []string{r.Registry}
	if r.Registry == "registry-1.docker.io" {
		// daemon 里配的加速地址优先,其次是公共镜像站,最后才是官方源
		前 := []string{}
		for _, m := range c.Mirrors {
			if u, err := url.Parse(strings.TrimSpace(m)); err == nil && u.Host != "" && u.Host != "registry-1.docker.io" {
				前 = append(前, u.Host)
			}
		}
		前 = append(前, 公共Hub镜像...)
		候选 = append(前, "registry-1.docker.io")
	}
	// 去重
	见过 := map[string]bool{}
	最终 := 候选[:0]
	for _, h := range 候选 {
		if !见过[h] {
			见过[h] = true
			最终 = append(最终, h)
		}
	}

	var 错误集 []string
	for _, 主机 := range 最终 {
		d, err := c.digestFrom(ctx, 主机, r.Repo, r.Tag, r.Registry)
		if err == nil && d != "" {
			return d, nil
		}
		if err != nil {
			错误集 = append(错误集, 主机+": "+err.Error())
		}
		if ctx.Err() != nil {
			break
		}
	}
	if len(错误集) == 0 {
		return "", fmt.Errorf("仓库未返回可核验的镜像摘要")
	}
	// 只保留最后两条,避免错误信息过长
	if len(错误集) > 2 {
		错误集 = 错误集[len(错误集)-2:]
	}
	return "", fmt.Errorf("所有镜像源均不可用(%s)", strings.Join(错误集, "; "))
}

func (c *Client) digestFrom(ctx context.Context, 主机, repo, tag, 原始registry string) (string, error) {
	base := "https://" + 主机
	path := "/v2/" + repo + "/manifests/" + tag

	resp, err := c.do(ctx, base+path, 主机+"/"+repo, false)
	if err != nil {
		return "", err
	}
	if resp.StatusCode == http.StatusUnauthorized {
		resp.Body.Close()
		tok, terr := c.token(ctx, resp, 主机, repo)
		if terr != nil {
			return "", terr
		}
		resp, err = c.do(ctx, base+path, 主机+"/"+repo, true, tok)
		if err != nil {
			return "", err
		}
	}
	defer resp.Body.Close()

	if resp.StatusCode == http.StatusTooManyRequests {
		return "", fmt.Errorf("%s 触发了镜像站限流,请稍后再试", 主机)
	}
	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 256))
		return "", fmt.Errorf("%s 返回 %d %s", 主机, resp.StatusCode, strings.TrimSpace(string(b)))
	}

	// 清单响应头优先
	if d := resp.Header.Get("Docker-Content-Digest"); d != "" {
		io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<16))
		return d, nil
	}
	// 头缺失时按 body 的 sha256 计算
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return "", err
	}
	return "sha256:" + sha256Hex(body), nil
}

func (c *Client) do(ctx context.Context, url, tokenKey string, auth bool, tok ...string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", strings.Join(清单类型, ", "))
	if auth && len(tok) > 0 && tok[0] != "" {
		req.Header.Set("Authorization", "Bearer "+tok[0])
	}
	return c.HTTP.Do(req)
}

// token 走 WWW-Authenticate 里给出的 realm/service 换匿名 token。
func (c *Client) token(ctx context.Context, resp *http.Response, 主机, repo string) (string, error) {
	挑战 := resp.Header.Get("WWW-Authenticate")
	if 挑战 == "" {
		// 有些站会返回 401 但没有任何认证信息(比如需要 Cookie 的私有代理),快速跳过
		return "", fmt.Errorf("%s 返回 401 且未提供认证方式", 主机)
	}
	realm, service := 解析挑战(挑战)
	if realm == "" {
		return "", fmt.Errorf("%s 的认证信息不完整", 主机)
	}
	u, err := url.Parse(realm)
	if err != nil {
		return "", err
	}
	q := u.Query()
	if service != "" {
		q.Set("service", service)
	}
	q.Set("scope", "repository:"+repo+":pull")
	u.RawQuery = q.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	r2, err := c.HTTP.Do(req)
	if err != nil {
		return "", err
	}
	defer r2.Body.Close()
	if r2.StatusCode != http.StatusOK {
		return "", fmt.Errorf("%s 的 token 接口返回 %d", 主机, r2.StatusCode)
	}
	var out struct {
		Token       string `json:"token"`
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(io.LimitReader(r2.Body, 1<<20)).Decode(&out); err != nil {
		return "", err
	}
	t := out.Token
	if t == "" {
		t = out.AccessToken
	}
	if t == "" {
		return "", fmt.Errorf("%s 未返回可用 token", 主机)
	}
	return t, nil
}

// 解析 Bearer realm="...",service="..."
func 解析挑战(h string) (realm, service string) {
	h = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(h), "Bearer"))
	for _, part := range strings.Split(h, ",") {
		kv := strings.SplitN(strings.TrimSpace(part), "=", 2)
		if len(kv) != 2 {
			continue
		}
		k := strings.TrimSpace(kv[0])
		v := strings.Trim(strings.TrimSpace(kv[1]), `"`)
		switch k {
		case "realm":
			realm = v
		case "service":
			service = v
		}
	}
	return
}
func sha256Hex(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}