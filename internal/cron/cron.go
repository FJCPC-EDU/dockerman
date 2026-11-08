// Package cron 提供最小可用的 5 段 cron 解析与下次执行时间计算。
// 支持:* / */n / a-b / a-b/n / 逗号列表,以及 @hourly @daily @weekly 等简写。
package cron

import (
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Schedule 是一条已解析的 cron 表达式。
type Schedule struct {
	Minute, Hour, Dom, Month, Dow map[int]bool
	Raw                           string
}

var 简写 = map[string]string{
	"@yearly":   "0 0 1 1 *",
	"@annually": "0 0 1 1 *",
	"@monthly":  "0 0 1 * *",
	"@weekly":   "0 0 * * 0",
	"@daily":    "0 0 * * *",
	"@midnight": "0 0 * * *",
	"@hourly":   "0 * * * *",
}

// Parse 解析 cron 表达式。
func Parse(expr string) (*Schedule, error) {
	raw := strings.TrimSpace(expr)
	if raw == "" {
		return nil, fmt.Errorf("cron 表达式不能为空")
	}
	if v, ok := 简写[strings.ToLower(raw)]; ok {
		raw = v
	}
	fields := strings.Fields(raw)
	if len(fields) != 5 {
		return nil, fmt.Errorf("cron 需要 5 段(分 时 日 月 周),当前 %d 段: %s", len(fields), expr)
	}
	minute, err := parseField(fields[0], 0, 59)
	if err != nil {
		return nil, fmt.Errorf("分钟字段: %w", err)
	}
	hour, err := parseField(fields[1], 0, 23)
	if err != nil {
		return nil, fmt.Errorf("小时字段: %w", err)
	}
	dom, err := parseField(fields[2], 1, 31)
	if err != nil {
		return nil, fmt.Errorf("日期字段: %w", err)
	}
	month, err := parseField(fields[3], 1, 12)
	if err != nil {
		return nil, fmt.Errorf("月份字段: %w", err)
	}
	dow, err := parseField(fields[4], 0, 6)
	if err != nil {
		return nil, fmt.Errorf("星期字段: %w", err)
	}
	return &Schedule{Minute: minute, Hour: hour, Dom: dom, Month: month, Dow: dow, Raw: raw}, nil
}

func parseField(field string, min, max int) (map[int]bool, error) {
	out := map[int]bool{}
	for _, part := range strings.Split(field, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			return nil, fmt.Errorf("空字段")
		}
		步长 := 1
		if i := strings.Index(part, "/"); i >= 0 {
			v, err := strconv.Atoi(part[i+1:])
			if err != nil || v <= 0 {
				return nil, fmt.Errorf("步长无效: %s", part)
			}
			步长 = v
			part = part[:i]
		}
		起, 止 := min, max
		switch {
		case part == "*" || part == "":
			// 保持全范围
		case strings.Contains(part, "-"):
			两段 := strings.SplitN(part, "-", 2)
			a, err1 := strconv.Atoi(两段[0])
			b, err2 := strconv.Atoi(两段[1])
			if err1 != nil || err2 != nil {
				return nil, fmt.Errorf("范围无效: %s", part)
			}
			起, 止 = a, b
		default:
			v, err := strconv.Atoi(part)
			if err != nil {
				return nil, fmt.Errorf("数值无效: %s", part)
			}
			if 步长 > 1 {
				起, 止 = v, max
			} else {
				起, 止 = v, v
			}
		}
		if 起 < min || 止 > max || 起 > 止 {
			return nil, fmt.Errorf("超出范围 %d-%d: %s", min, max, part)
		}
		for v := 起; v <= 止; v += 步长 {
			out[v] = true
		}
	}
	return out, nil
}

// Next 返回 after 之后的下一次执行时间(精确到分钟)。一年内找不到则返回零值。
func (s *Schedule) Next(after time.Time) time.Time {
	t := after.Truncate(time.Minute).Add(time.Minute)
	// 最多向前找一年,避免非法组合(如 2 月 31 日)死循环
	for i := 0; i < 366*24*60; i++ {
		if s.Month[int(t.Month())] && s.Dom[t.Day()] && s.Dow[int(t.Weekday())] &&
			s.Hour[t.Hour()] && s.Minute[t.Minute()] {
			return t
		}
		t = t.Add(time.Minute)
	}
	return time.Time{}
}

// Describe 生成中文可读描述,用于界面提示。
func Describe(expr string) string {
	s, err := Parse(expr)
	if err != nil {
		return "表达式无效"
	}
	if len(s.Minute) == 60 && len(s.Hour) == 24 {
		return "每分钟"
	}
	// */n 型分钟
	if len(s.Hour) == 24 && 分钟等差(s.Minute) > 1 && s.Minute[0] {
		return fmt.Sprintf("每 %d 分钟", 分钟等差(s.Minute))
	}
	if len(s.Hour) == 24 && len(s.Minute) == 1 {
		return fmt.Sprintf("每小时第 %d 分", 唯一值(s.Minute))
	}
	if len(s.Minute) == 1 && len(s.Hour) == 1 {
		return fmt.Sprintf("每天 %02d:%02d", 唯一值(s.Hour), 唯一值(s.Minute))
	}
	if len(s.Minute) == 1 && len(s.Hour) > 1 {
		return fmt.Sprintf("每天 %d 个整点:%02d 分", len(s.Hour), 唯一值(s.Minute))
	}
	return "自定义:" + s.Raw
}

// 分钟等差 返回集合里相邻值的固定间隔,非等差返回 0。
func 分钟等差(m map[int]bool) int {
	值 := make([]int, 0, len(m))
	for k := range m {
		值 = append(值, k)
	}
	if len(值) < 2 {
		return 0
	}
	sort.Ints(值)
	间隔 := 值[1] - 值[0]
	for i := 2; i < len(值); i++ {
		if 值[i]-值[i-1] != 间隔 {
			return 0
		}
	}
	return 间隔
}

func 唯一值(m map[int]bool) int {
	for k := range m {
		return k
	}
	return 0
}