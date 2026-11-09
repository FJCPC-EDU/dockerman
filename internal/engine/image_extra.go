package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os/exec"
	"strings"
)

// ImageHistoryLayer 是镜像构建历史的一层。
type ImageHistoryLayer struct {
	ID        string `json:"Id"`
	Created   int64  `json:"Created"`
	CreatedBy string `json:"CreatedBy"`
	Tags      []string `json:"Tags"`
	Size      int64  `json:"Size"`
	Comment   string `json:"Comment"`
}

// ImageHistory 返回镜像的构建历史层。
func (c *Client) ImageHistory(ctx context.Context, id string) ([]ImageHistoryLayer, error) {
	var out []ImageHistoryLayer
	err := c.Do(ctx, http.MethodGet, "/images/"+pathSeg(id)+"/history", nil, &out)
	return out, err
}

// ExportImage 把镜像导出为 tar 流写入 w(流式,不占内存)。
// 使用 docker CLI 的 save,因为 Engine API 的 GET /images/get 在多镜像时打包格式不同。
func (c *Client) ExportImage(ctx context.Context, ref string, w io.Writer) error {
	if strings.TrimSpace(ref) == "" {
		return fmt.Errorf("镜像引用不能为空")
	}
	cmd := exec.CommandContext(ctx, "docker", "image", "save", ref)
	cmd.Stdout = w
	var 错误输出 strings.Builder
	cmd.Stderr = &错误输出
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("导出镜像失败: %v %s", err, 错误输出.String())
	}
	return nil
}

// LoadImage 从 tar 流导入镜像(docker load)。
func (c *Client) LoadImage(ctx context.Context, r io.Reader) (string, error) {
	cmd := exec.CommandContext(ctx, "docker", "image", "load")
	cmd.Stdin = r
	out, err := cmd.CombinedOutput()
	if err != nil {
		return "", fmt.Errorf("导入镜像失败: %v %s", err, strings.TrimSpace(string(out)))
	}
	return strings.TrimSpace(string(out)), nil
}

// UntagImage 删除镜像的某个标签(通过删除 tag 引用,镜像层保留)。
func (c *Client) UntagImage(ctx context.Context, ref string) error {
	return c.Do(ctx, http.MethodDelete, "/images/"+pathSeg(ref), nil, nil)
}

// InspectImageRaw 返回原始 inspect JSON(供详情弹窗)。
func (c *Client) InspectImageRaw(ctx context.Context, id string) (json.RawMessage, error) {
	return c.InspectImage(ctx, id)
}