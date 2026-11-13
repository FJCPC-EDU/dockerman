package tasks

import (
	"strings"
	"testing"
	"time"
)

func TestParseValid(t *testing.T) {
	f, err := Parse("* * * * *")
	if err != nil {
		t.Fatalf("Parse 全通配: %v", err)
	}
	for i := 0; i < 5; i++ {
		if !f[i].any {
			t.Errorf("第 %d 段应为 any", i+1)
		}
	}
	f, err = Parse("*/5 * * * *")
	if err != nil {
		t.Fatalf("Parse */5: %v", err)
	}
	if f[0].any {
		t.Fatal("分钟段不应为 any")
	}
	for v := 0; v < 60; v++ {
		want := v%5 == 0
		if f[0].values[v] != want {
			t.Errorf("分钟 %d = %v, want %v", v, f[0].values[v], want)
		}
	}
	if !f[1].any || !f[2].any || !f[3].any || !f[4].any {
		t.Error("其余四段应为 any")
	}
}

func TestParseInvalid(t *testing.T) {
	cases := []struct{ expr, want string }{
		{"* * * *", "五段"},
		{"* * * * * *", "五段"},
		{"", "五段"},
		{"60 * * * *", "超出范围"},
		{"* 24 * * *", "超出范围"},
		{"* * 0 * *", "超出范围"},
		{"* * * 13 *", "超出范围"},
		{"* * * * 8", "超出范围"},
		{"5-1 * * * *", "超出范围"},
		{"*/0 * * * *", "步长无效"},
		{"*/x * * * *", "步长无效"},
		{"a * * * *", "数值无效"},
		{"1,,2 * * * *", "数值无效"},
		{"@ * * * *", "数值无效"},
	}
	for _, c := range cases {
		t.Run(c.expr, func(t *testing.T) {
			_, err := Parse(c.expr)
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("Parse(%q) err = %v, want 含 %q", c.expr, err, c.want)
			}
		})
	}
	// 段号定位
	if _, err := Parse("* 24 * * *"); err == nil || !strings.Contains(err.Error(), "第 2 段") {
		t.Errorf("错误应标注段号: %v", err)
	}
}

func TestNextAsiaShanghai(t *testing.T) {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		t.Fatalf("LoadLocation: %v", err)
	}
	after := time.Date(2026, 3, 10, 10, 7, 30, 0, loc)
	next, ok := Next("*/5 * * * *", "Asia/Shanghai", after)
	if !ok {
		t.Fatal("Next 返回 false")
	}
	want := time.Date(2026, 3, 10, 10, 10, 0, 0, loc)
	if !next.Equal(want) {
		t.Fatalf("Next = %v, want %v", next, want)
	}
	if !next.After(after) || next.Location().String() != "Asia/Shanghai" {
		t.Errorf("Next 时区或顺序不对: %v", next)
	}
	// 恰好落在匹配点时也不补跑该分钟
	onDot := time.Date(2026, 3, 10, 10, 5, 0, 0, loc)
	next2, ok := Next("*/5 * * * *", "Asia/Shanghai", onDot)
	if !ok || !next2.Equal(want) {
		t.Fatalf("Next(10:05) = %v (%v), want 10:10", next2, ok)
	}
	// 通配每分钟
	next3, ok := Next("* * * * *", "Asia/Shanghai", after)
	if !ok || !next3.Equal(time.Date(2026, 3, 10, 10, 8, 0, 0, loc)) {
		t.Fatalf("Next 每分钟 = %v (%v)", next3, ok)
	}
	if _, ok := Next("bad", "Asia/Shanghai", after); ok {
		t.Error("非法表达式应返回 false")
	}
	if _, ok := Next("* * * * *", "Not/AZone", after); ok {
		t.Error("非法时区应返回 false")
	}
}

func TestDescribe(t *testing.T) {
	if got := Describe("* * * * *"); got != "每分钟" {
		t.Fatalf("Describe(每分钟) = %q", got)
	}
	if got := Describe("bad expr"); got != "无效表达式" {
		t.Fatalf("Describe(非法) = %q", got)
	}
	if got := Describe("*/5 * * * *"); got != "分钟 0,5,10,15,20,25,30,35,40,45,50,55" {
		t.Fatalf("Describe(*/5) = %q", got)
	}
}

func TestLockKey(t *testing.T) {
	cases := []struct{ kind, target, want string }{
		{"compose_update", "x", "project:x"},
		{"container_start", "c", "container:c"},
		{"image_pull", "r", "image_pull:r"},
	}
	for _, c := range cases {
		if got := LockKey(c.kind, c.target); got != c.want {
			t.Errorf("LockKey(%q,%q) = %q, want %q", c.kind, c.target, got, c.want)
		}
	}
}

func TestTryLock(t *testing.T) {
	m := New(nil, nil, nil)
	defer m.Stop()
	if !m.TryLock("k") {
		t.Fatal("首次加锁应为 true")
	}
	if m.TryLock("k") {
		t.Fatal("重入应为 false")
	}
	if !m.TryLock("other") {
		t.Fatal("不同 key 应互不影响")
	}
	m.Unlock("k")
	if !m.TryLock("k") {
		t.Fatal("Unlock 后应可再次加锁")
	}
	m.Unlock("k")
	m.Unlock("k") // 幂等
}
