package compose

import (
	"errors"
	"fmt"
	"strings"

	"gopkg.in/yaml.v3"
)

// validateYAML checks syntax and that a compose document has a services mapping.
func validateYAML(b []byte) error {
	var doc yaml.Node
	if err := yaml.Unmarshal(b, &doc); err != nil {
		return err
	}
	if len(doc.Content) == 0 {
		return errors.New("文件为空")
	}
	var root yaml.Node
	if doc.Content[0].Kind == yaml.DocumentNode && len(doc.Content[0].Content) > 0 {
		root = *doc.Content[0].Content[0]
	} else {
		root = *doc.Content[0]
	}
	if root.Kind != yaml.MappingNode {
		return errors.New("Compose 文件顶层必须是映射")
	}
	hasServices := false
	for i := 0; i+1 < len(root.Content); i += 2 {
		if root.Content[i].Value == "services" {
			hasServices = true
			if root.Content[i+1].Kind != yaml.MappingNode {
				return errors.New("services 必须是映射")
			}
			for j := 0; j+1 < len(root.Content[i+1].Content); j += 2 {
				svc := root.Content[i+1].Content[j+1]
				if svc.Kind != yaml.MappingNode && svc.Kind != 0 {
					return fmt.Errorf("服务 %q 定义无效", root.Content[i+1].Content[j].Value)
				}
			}
		}
	}
	if !hasServices {
		return errors.New("缺少 services 定义")
	}
	return nil
}

// ValidateContent is used before saving; .env files are validated as KEY=VALUE lines.
func ValidateContent(name string, b []byte) error {
	if !strings.HasSuffix(name, ".env") && name != ".env" {
		return validateYAML(b)
	}
	for i, line := range strings.Split(string(b), "\n") {
		t := strings.TrimSpace(line)
		if t == "" || strings.HasPrefix(t, "#") {
			continue
		}
		if !strings.Contains(t, "=") {
			return fmt.Errorf(".env 第 %d 行不是 KEY=VALUE 格式", i+1)
		}
	}
	return nil
}
