package api

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/xml"
	"fmt"
	"html"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// 教程源:一个 RSS/Atom 地址。可用 TUTORIAL_RSS_URL 指定,也可在设置页保存。
type tutorialStore struct {
	mu       sync.RWMutex
	fetched  time.Time
	articles []TutorialArticle
	err      string
}

var 教程缓存 tutorialStore

// TutorialArticle 是一篇文章(列表只带摘要,详情才带正文)。
type TutorialArticle struct {
	Slug      string    `json:"slug"`
	Title     string    `json:"title"`
	Link      string    `json:"link"`
	Summary   string    `json:"summary"`
	Published time.Time `json:"published"`
	Content   string    `json:"content,omitempty"`
}

type rssFeed struct {
	Channel struct {
		Items []rssItem `xml:"item"`
	} `xml:"channel"`
	Entries []atomEntry `xml:"entry"`
}

type rssItem struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	Description string `xml:"description"`
	Content     string `xml:"encoded"`
	PubDate     string `xml:"pubDate"`
	GUID        string `xml:"guid"`
}

type atomEntry struct {
	Title   string `xml:"title"`
	Summary string `xml:"summary"`
	Content string `xml:"content"`
	Updated string `xml:"updated"`
	Link    struct {
		Href string `xml:"href,attr"`
	} `xml:"link"`
	ID string `xml:"id"`
}

var 标签 = regexp.MustCompile(`<[^>]+>`)

func 去标签(s string) string {
	s = 标签.ReplaceAllString(s, " ")
	s = html.UnescapeString(s)
	return strings.Join(strings.Fields(s), " ")
}

// 内置默认教程源;用户可在设置页覆盖。
const 默认教程源 = "https://www.ruanyifeng.com/blog/atom.xml"

// 教程源地址:环境变量 > 用户配置 > 内置默认。
func (s *Server) 教程源() string {
	if v := strings.TrimSpace(os.Getenv("TUTORIAL_RSS_URL")); v != "" {
		return v
	}
	// 用户可以在设置里保存到数据目录的同名文件
	b, err := os.ReadFile(filepath.Join(s.DataDir, "tutorial-rss.txt"))
	if err != nil {
		return 默认教程源
	}
	if v := strings.TrimSpace(string(b)); v != "" {
		return v
	}
	return 默认教程源
}

// 抓取并解析 RSS
func (s *Server) 抓取教程(force bool) ([]TutorialArticle, string) {
	教程缓存.mu.RLock()
	新鲜 := time.Since(教程缓存.fetched) < 10*time.Minute
	已有 := 教程缓存.articles
	错 := 教程缓存.err
	教程缓存.mu.RUnlock()
	if !force && 新鲜 && len(已有) > 0 {
		return 已有, 错
	}

	源 := s.教程源()
	if 源 == "" {
		return nil, "尚未配置教程 RSS 源"
	}
	cli := &http.Client{Timeout: 20 * time.Second}
	resp, err := cli.Get(源)
	if err != nil {
		return nil, "拉取教程源失败: " + err.Error()
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Sprintf("教程源返回 %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return nil, "读取教程内容失败: " + err.Error()
	}

	var feed rssFeed
	if err := xml.Unmarshal(body, &feed); err != nil {
		return nil, "解析教程源失败(需要 RSS 或 Atom): " + err.Error()
	}

	out := []TutorialArticle{}
	for _, it := range feed.Channel.Items {
		标题 := strings.TrimSpace(it.Title)
		if 标题 == "" {
			continue
		}
		正文 := it.Content
		if 正文 == "" {
			正文 = it.Description
		}
		摘要 := 去标签(it.Description)
		if 摘要 == "" {
			摘要 = 去标签(正文)
		}
		if len(摘要) > 160 {
			摘要 = 摘要[:160] + "…"
		}
		out = append(out, TutorialArticle{
			Slug:      slugOf(标题 + it.Link),
			Title:     标题,
			Link:      strings.TrimSpace(it.Link),
			Summary:   摘要,
			Published: parseTime(it.PubDate),
			Content:   正文,
		})
	}
	for _, e := range feed.Entries {
		标题 := strings.TrimSpace(e.Title)
		if 标题 == "" {
			continue
		}
		正文 := e.Content
		if 正文 == "" {
			正文 = e.Summary
		}
		out = append(out, TutorialArticle{
			Slug:      slugOf(标题 + e.ID),
			Title:     标题,
			Link:      e.Link.Href,
			Summary:   去标签(e.Summary),
			Published: parseTime(e.Updated),
			Content:   正文,
		})
	}

	sort.SliceStable(out, func(i, j int) bool { return out[i].Published.After(out[j].Published) })

	教程缓存.mu.Lock()
	教程缓存.articles = out
	教程缓存.fetched = time.Now()
	教程缓存.err = ""
	教程缓存.mu.Unlock()
	return out, ""
}

func slugOf(s string) string {
	h := sha1.Sum([]byte(s))
	return hex.EncodeToString(h[:8])
}

func parseTime(s string) time.Time {
	s = strings.TrimSpace(s)
	for _, layout := range []string{
		time.RFC1123Z, time.RFC1123, time.RFC822Z, time.RFC822,
		time.RFC3339, time.RFC3339Nano, "2006-01-02T15:04:05Z07:00", "2006-01-02 15:04:05", "2006-01-02",
	} {
		if t, err := time.Parse(layout, s); err == nil {
			return t
		}
	}
	return time.Time{}
}

// listTutorials 返回教程列表(不含正文)。
func (s *Server) listTutorials(w http.ResponseWriter, r *http.Request) {
	force := r.URL.Query().Get("refresh") == "1"
	articles, errText := s.抓取教程(force)
	列表 := make([]TutorialArticle, 0, len(articles))
	for _, a := range articles {
		a.Content = ""
		列表 = append(列表, a)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"source":   s.教程源(),
		"count":    len(列表),
		"articles": 列表,
		"error":    errText,
	})
}

// getTutorial 返回单篇正文。
func (s *Server) getTutorial(w http.ResponseWriter, r *http.Request) {
	slug := r.PathValue("slug")
	articles, errText := s.抓取教程(false)
	if errText != "" && len(articles) == 0 {
		writeError(w, http.StatusBadGateway, errText)
		return
	}
	for _, a := range articles {
		if a.Slug == slug {
			writeJSON(w, http.StatusOK, a)
			return
		}
	}
	writeError(w, http.StatusNotFound, "文章不存在")
}

// setTutorialSource 保存教程源地址。
func (s *Server) setTutorialSource(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u := strings.TrimSpace(req.URL)
	if u != "" && !strings.HasPrefix(u, "http://") && !strings.HasPrefix(u, "https://") {
		writeError(w, http.StatusBadRequest, "只支持 http/https 的 RSS 地址")
		return
	}
	if err := os.WriteFile(filepath.Join(s.DataDir, "tutorial-rss.txt"), []byte(u), 0o644); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	教程缓存.mu.Lock()
	教程缓存.fetched = time.Time{}
	教程缓存.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]string{"message": "教程源已保存"})
}