package cron

import (
	"testing"
	"time"
)

func TestNextSimple(t *testing.T) {
	// 每天 03:30
	s, err := Parse("30 3 * * *")
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 11, 9, 10, 0, 0, 0, time.Local)
	got := s.Next(base)
	want := time.Date(2026, 11, 10, 3, 30, 0, 0, time.Local)
	if !got.Equal(want) {
		t.Fatalf("期望 %v,得到 %v", want, got)
	}
}

func TestNextEveryNMinutes(t *testing.T) {
	s, err := Parse("*/15 * * * *")
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 11, 9, 10, 7, 0, 0, time.Local)
	got := s.Next(base)
	want := time.Date(2026, 11, 9, 10, 15, 0, 0, time.Local)
	if !got.Equal(want) {
		t.Fatalf("期望 %v,得到 %v", want, got)
	}
}

func TestNextHourlyRange(t *testing.T) {
	// 9-18 点的每 5 分钟
	s, err := Parse("*/5 9-18 * * *")
	if err != nil {
		t.Fatal(err)
	}
	base := time.Date(2026, 11, 9, 19, 0, 0, 0, time.Local)
	got := s.Next(base)
	want := time.Date(2026, 11, 10, 9, 0, 0, 0, time.Local)
	if !got.Equal(want) {
		t.Fatalf("期望 %v,得到 %v", want, got)
	}
}

func TestParseRejectsBadInput(t *testing.T) {
	for _, bad := range []string{"", "* * *", "60 * * * *", "* 24 * * *", "a b c d e", "*/0 * * * *"} {
		if _, err := Parse(bad); err == nil {
			t.Errorf("%q 应被拒绝", bad)
		}
	}
}

func TestShortcuts(t *testing.T) {
	for _, expr := range []string{"@hourly", "@daily", "@weekly", "@monthly"} {
		if _, err := Parse(expr); err != nil {
			t.Errorf("%q 应可解析: %v", expr, err)
		}
	}
	// @daily 应等于 0 0 * * *
	s, _ := Parse("@daily")
	base := time.Date(2026, 11, 9, 15, 30, 0, 0, time.Local)
	if got := s.Next(base); !got.Equal(time.Date(2026, 11, 10, 0, 0, 0, 0, time.Local)) {
		t.Fatalf("@daily 计算错误: %v", got)
	}
}

func TestDescribe(t *testing.T) {
	if d := Describe("0 3 * * *"); d != "每天 03:00" {
		t.Errorf("描述错误: %s", d)
	}
	if d := Describe("bad"); d != "表达式无效" {
		t.Errorf("非法表达式描述错误: %s", d)
	}
}