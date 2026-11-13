package common

import (
	"regexp"
	"strings"
)

var secretKV = regexp.MustCompile(`(?i)(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|credential|bearer|webhook[_-]?key|private[_-]?key|key)\s*([:=])\s*("[^"]*"|'[^']*'|[^\s,;&#]+)`)

var webhookURL = regexp.MustCompile(`https?://[^\s"'<>]*qyapi\.weixin\.qq\.com[^\s"'<>]*`)

var envLine = regexp.MustCompile(`(?m)^(\s*[A-Za-z_][A-Za-z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|KEY|CREDENTIAL)[A-Za-z0-9_]*\s*=\s*)(.*)$`)

// Redact masks credential-shaped values before anything reaches logs, audits or notifications.
func Redact(s string) string {
	s = webhookURL.ReplaceAllString(s, "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=***")
	s = secretKV.ReplaceAllString(s, "${1}${2}***")
	s = envLine.ReplaceAllString(s, "${1}***")
	return s
}

const maxLogBytes = 256 * 1024

// BoundedLog keeps a tail of emitted text; it never grows unbounded.
type BoundedLog struct {
	buf   strings.Builder
	total int
}

func (b *BoundedLog) Write(p []byte) (int, error) {
	b.total += len(p)
	if b.buf.Len()+len(p) > maxLogBytes {
		marker := "…[较早日志已截断]\n"
		keep := maxLogBytes - len(marker)
		var tail string
		if len(p) >= keep {
			tail = string(p[len(p)-keep:])
		} else {
			old := b.buf.String()
			tail = old[len(old)-(keep-len(p)):] + string(p)
		}
		b.buf.Reset()
		b.buf.WriteString(marker)
		b.buf.WriteString(tail)
		return len(p), nil
	}
	b.buf.Write(p)
	return len(p), nil
}

func (b *BoundedLog) String() string { return b.buf.String() }
func (b *BoundedLog) Total() int     { return b.total }
func (b *BoundedLog) Bytes() int     { return b.buf.Len() }

// ShortID shortens a Docker ID for tables while keeping it recognisable.
func ShortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}

func Clamp(n, min, max int) int {
	if n < min {
		return min
	}
	if n > max {
		return max
	}
	return n
}
