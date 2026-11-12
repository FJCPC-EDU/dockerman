package store

import (
	"context"
	"strings"
	"testing"
	"time"
)

func openTestDB(t *testing.T) *DB {
	t.Helper()
	d, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d
}

func TestOpenMigrate(t *testing.T) {
	d := openTestDB(t)
	for _, table := range []string{"users", "sessions", "settings", "tasks", "runs", "audits", "samples"} {
		var n int
		if err := d.sql.QueryRow(`SELECT COUNT(*) FROM ` + table).Scan(&n); err != nil {
			t.Errorf("migrate 缺表 %s: %v", table, err)
		}
	}
	if has, err := d.HasAdmin(context.Background()); err != nil || has {
		t.Fatalf("初始 HasAdmin = (%v, %v), want (false, nil)", has, err)
	}
}

func TestAdmin(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	if err := d.CreateAdmin(ctx, "yg", "hash-1"); err != nil {
		t.Fatalf("CreateAdmin: %v", err)
	}
	if has, _ := d.HasAdmin(ctx); !has {
		t.Fatal("CreateAdmin 后 HasAdmin 应为 true")
	}
	if h, err := d.AdminHash(ctx); err != nil || h != "hash-1" {
		t.Fatalf("AdminHash = (%q, %v)", h, err)
	}
	if err := d.UpdatePassword(ctx, "hash-2"); err != nil {
		t.Fatalf("UpdatePassword: %v", err)
	}
	if h, err := d.AdminHash(ctx); err != nil || h != "hash-2" {
		t.Fatalf("更新后 AdminHash = (%q, %v)", h, err)
	}
}

func TestSessions(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	exp, err := d.CreateSession(ctx, "tok-1", "csrf-1")
	if err != nil || exp.Before(time.Now().Add(11*time.Hour)) {
		t.Fatalf("CreateSession = (%v, %v), exp 应约为 12h 后", exp, err)
	}
	if csrf, ok, err := d.Session(ctx, "tok-1"); err != nil || !ok || csrf != "csrf-1" {
		t.Fatalf("Session = (%q, %v, %v)", csrf, ok, err)
	}
	if _, ok, err := d.Session(ctx, "missing"); err != nil || ok {
		t.Fatalf("不存在的会话 = (%v, %v), want (false, nil)", ok, err)
	}
	if err := d.DeleteSession(ctx, "tok-1"); err != nil {
		t.Fatalf("DeleteSession: %v", err)
	}
	if _, ok, _ := d.Session(ctx, "tok-1"); ok {
		t.Fatal("删除后仍可读取会话")
	}

	// 过期会话：Session 视为无效，CleanSessions 清掉超过 1h 的行，保留刚过期的行。
	old := time.Now().Add(-2 * time.Hour).Unix()
	justExpired := time.Now().Add(-30 * time.Minute).Unix()
	if _, err := d.sql.Exec(`INSERT INTO sessions(token_hash,csrf,expires) VALUES(?,?,?)`, "old", "c-old", old); err != nil {
		t.Fatal(err)
	}
	if _, err := d.sql.Exec(`INSERT INTO sessions(token_hash,csrf,expires) VALUES(?,?,?)`, "just", "c-just", justExpired); err != nil {
		t.Fatal(err)
	}
	if _, ok, _ := d.Session(ctx, "old"); ok {
		t.Fatal("过期会话应返回 ok=false")
	}
	d.CleanSessions()
	var n int
	if err := d.sql.QueryRow(`SELECT COUNT(*) FROM sessions WHERE token_hash='old'`).Scan(&n); err != nil || n != 0 {
		t.Fatalf("CleanSessions 后 old 行数 = %d (%v), want 0", n, err)
	}
	if err := d.sql.QueryRow(`SELECT COUNT(*) FROM sessions WHERE token_hash='just'`).Scan(&n); err != nil || n != 1 {
		t.Fatalf("CleanSessions 误删 30 分钟前过期的会话: %d (%v)", n, err)
	}
}

func TestSettings(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	if v, err := d.Setting(ctx, "missing"); err != nil || v != "" {
		t.Fatalf("缺失 Setting = (%q, %v)", v, err)
	}
	if err := d.SetSetting(ctx, "k", "v1"); err != nil {
		t.Fatal(err)
	}
	if err := d.SetSetting(ctx, "k", "v2"); err != nil {
		t.Fatal(err)
	}
	if v, _ := d.Setting(ctx, "k"); v != "v2" {
		t.Fatalf("SetSetting upsert = %q, want v2", v)
	}
	type cfg struct {
		A int    `json:"a"`
		B string `json:"b"`
	}
	if err := d.SetJSON(ctx, "cfg", cfg{A: 7, B: "x"}); err != nil {
		t.Fatal(err)
	}
	var got cfg
	if err := d.GetJSON(ctx, "cfg", &got); err != nil || got != (cfg{7, "x"}) {
		t.Fatalf("GetJSON = (%+v, %v)", got, err)
	}
	var zero cfg
	if err := d.GetJSON(ctx, "none", &zero); err != nil || zero != (cfg{}) {
		t.Fatalf("缺失 GetJSON = (%+v, %v)", zero, err)
	}
}

func TestAudits(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	d.Audit(ctx, "alice", "login", "admin", "success")
	d.Audit(ctx, "bob", "logout", "admin", "failure")
	list, err := d.Audits(ctx, 10)
	if err != nil || len(list) != 2 {
		t.Fatalf("Audits = (%d 条, %v)", len(list), err)
	}
	if list[0]["actor"] != "bob" || list[0]["action"] != "logout" || list[0]["result"] != "failure" {
		t.Errorf("最新一条应为 bob: %+v", list[0])
	}
	if list[1]["actor"] != "alice" {
		t.Errorf("第二条应为 alice: %+v", list[1])
	}
	if _, ok := list[0]["at"].(int64); !ok {
		t.Errorf("at 字段类型错误: %T", list[0]["at"])
	}
}

func TestSamples(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	now := time.Now().Unix()
	d.AddSample(ctx, Sample{At: now - 100, Running: 1, CPU: 1.5, Mem: 2.5})
	d.AddSample(ctx, Sample{At: now - 50, Running: 2, CPU: 3.5, Mem: 4.5})
	d.AddSample(ctx, Sample{At: now - 49*3600, Running: 9, CPU: 9.9}) // 49h 前，应被 48h 清理
	list, err := d.Samples(ctx)
	if err != nil || len(list) != 2 {
		t.Fatalf("Samples = (%d 条, %v), want 2", len(list), err)
	}
	if list[0].At != now-100 || list[1].At != now-50 {
		t.Errorf("Samples 未按 at 升序或 48h 清理失效: %+v", list)
	}
	if list[0].Running != 1 || list[0].CPU != 1.5 || list[0].Mem != 2.5 {
		t.Errorf("Sample 字段丢失: %+v", list[0])
	}
}

func TestTasks(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	tk := &Task{Name: "t1", Kind: "compose_update", Target: "x", Cron: "* * * * *", TZ: "Asia/Shanghai", Enabled: true, Options: `{}`}
	if err := d.SaveTask(ctx, tk); err != nil {
		t.Fatalf("SaveTask insert: %v", err)
	}
	if tk.ID == 0 || tk.CreatedAt == 0 {
		t.Fatalf("SaveTask 未回填 ID/CreatedAt: %+v", tk)
	}
	if list, err := d.Tasks(ctx); err != nil || len(list) != 1 || list[0].Name != "t1" || !list[0].Enabled {
		t.Fatalf("Tasks = (%+v, %v)", list, err)
	}
	if got, err := d.Task(ctx, tk.ID); err != nil || got.Name != "t1" || got.Options != `{}` {
		t.Fatalf("Task = (%+v, %v)", got, err)
	}
	tk.Name = "t1-updated"
	if err := d.SaveTask(ctx, tk); err != nil {
		t.Fatalf("SaveTask update: %v", err)
	}
	if got, _ := d.Task(ctx, tk.ID); got.Name != "t1-updated" {
		t.Fatalf("更新未生效: %+v", got)
	}
	bad := &Task{Name: "bad", Options: "{not json"}
	if err := d.SaveTask(ctx, bad); err == nil || !strings.Contains(err.Error(), "合法 JSON") {
		t.Fatalf("非法 Options 未报错: %v", err)
	}
	if list, _ := d.Tasks(ctx); len(list) != 1 {
		t.Fatalf("非法任务被插入: %+v", list)
	}
	if err := d.DeleteTask(ctx, tk.ID); err != nil {
		t.Fatalf("DeleteTask: %v", err)
	}
	if list, _ := d.Tasks(ctx); len(list) != 0 {
		t.Fatalf("删除后仍有任务: %+v", list)
	}
}

func TestRuns(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	taskID := int64(42)
	r := &Run{TaskID: &taskID, Source: "manual", Kind: "compose_update", Target: "x"}
	if err := d.StartRun(ctx, r); err != nil {
		t.Fatalf("StartRun: %v", err)
	}
	if r.ID == 0 || r.Started == 0 {
		t.Fatalf("StartRun 未回填: %+v", r)
	}
	if got, err := d.Run(ctx, r.ID); err != nil || got.Status != "running" || got.Finished != nil {
		t.Fatalf("StartRun 后 Run = (%+v, %v)", got, err)
	}
	d.AppendRunLog(ctx, r.ID, "line1\n")
	if got, _ := d.Run(ctx, r.ID); !strings.Contains(got.Log, "line1") {
		t.Fatalf("AppendRunLog 未生效: %+v", got)
	}
	d.FinishRun(ctx, r.ID, "success", "", "final log")
	got, err := d.Run(ctx, r.ID)
	if err != nil || got.Status != "success" || got.Finished == nil || got.Log != "final log" {
		t.Fatalf("FinishRun 后 Run = (%+v, %v)", got, err)
	}
	if list, err := d.Runs(ctx, taskID, 10); err != nil || len(list) != 1 || list[0].ID != r.ID {
		t.Fatalf("Runs(taskID) = (%+v, %v)", list, err)
	}
	if list, err := d.Runs(ctx, 0, 10); err != nil || len(list) != 1 {
		t.Fatalf("Runs(0) = (%+v, %v)", list, err)
	}
}

func TestInterruptRunning(t *testing.T) {
	ctx := context.Background()
	d := openTestDB(t)
	mk := func() *Run {
		r := &Run{Source: "manual", Kind: "k", Target: "t"}
		if err := d.StartRun(ctx, r); err != nil {
			t.Fatal(err)
		}
		return r
	}
	r1, r2, r3 := mk(), mk(), mk()
	d.FinishRun(ctx, r3.ID, "success", "", "done")
	n, err := d.InterruptRunning(ctx)
	if err != nil || n != 2 {
		t.Fatalf("InterruptRunning = (%d, %v), want (2, nil)", n, err)
	}
	for _, id := range []int64{r1.ID, r2.ID} {
		got, err := d.Run(ctx, id)
		if err != nil || got.Status != "interrupted" || !strings.Contains(got.Error, "应用重启") || got.Finished == nil {
			t.Errorf("run %d 未被正确标记: %+v (%v)", id, got, err)
		}
	}
	got3, err := d.Run(ctx, r3.ID)
	if err != nil || got3.Status != "success" || got3.Error != "" {
		t.Errorf("已 finished 记录被误改: %+v (%v)", got3, err)
	}
	if n2, _ := d.InterruptRunning(ctx); n2 != 0 {
		t.Errorf("重复 InterruptRunning 应返回 0, got %d", n2)
	}
}
