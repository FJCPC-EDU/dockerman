package tasks

import (
	"context"
	"strings"
	"testing"
	"time"

	"dockerman/internal/notify"
	"dockerman/internal/store"
)

// blockingExec holds the run until release is closed, so the test can observe
// whether the resource lock is still held DURING execution (not just at start).
type blockingExec struct {
	started chan struct{}
	release chan struct{}
}

func (b *blockingExec) Execute(ctx context.Context, runID int64, kind, target, options string, emit func(string)) error {
	close(b.started)
	select {
	case <-b.release:
	case <-ctx.Done():
	}
	return nil
}

func TestLockKeyCoversAllManualOps(t *testing.T) {
	// 手动 compose op 的 kind 是 "compose_"+op；定时 kind 是 compose_update。
	// 同一项目必须落到同一把锁，否则「部署与停止同时发生」的硬约束失效。
	for _, kind := range []string{
		"compose_config", "compose_up", "compose_down", "compose_ps", "compose_logs",
		"compose_pull", "compose_start", "compose_stop", "compose_restart", "compose_update",
		"compose_clean",
	} {
		if got := LockKey(kind, "demo"); got != "project:demo" {
			t.Errorf("LockKey(%q) = %q, want project:demo", kind, got)
		}
	}
	for _, kind := range []string{"container_start", "container_stop", "container_restart", "container_remove"} {
		if got := LockKey(kind, "c1"); got != "container:c1" {
			t.Errorf("LockKey(%q) = %q, want container:c1", kind, got)
		}
	}
	if LockKey("compose_update", "a") == LockKey("compose_update", "b") {
		t.Error("不同项目不应共用一把锁")
	}
	if LockKey("compose_update", "demo") == LockKey("container_start", "demo") {
		t.Error("项目与容器不应共用一把锁")
	}
}

func TestRunTaskLockCoversExecution(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	exec := &blockingExec{started: make(chan struct{}), release: make(chan struct{})}
	m := New(db, exec, notify.New(db))
	defer m.Stop()

	task := store.Task{ID: 1, Name: "部署 demo", Kind: "compose_update", Target: "demo", Cron: "0 3 * * *", TZ: "Asia/Shanghai", Enabled: true, Options: "{}"}
	id, err := m.RunTask(ctx, task, "manual")
	if err != nil {
		t.Fatalf("RunTask: %v", err)
	}

	select {
	case <-exec.started:
	case <-time.After(3 * time.Second):
		t.Fatal("Execute 未被调用")
	}

	key := LockKey(task.Kind, task.Target)
	if m.TryLock(key) {
		m.Unlock(key)
		t.Fatal("执行期间同一资源应仍被锁住（锁必须覆盖整个异步执行期）")
	}
	// 冲突的手动 op（stop）也必须与正在执行的 update 互斥
	if got := LockKey("compose_stop", task.Target); got != key {
		t.Fatalf("compose_stop 与 compose_update 未共用锁: %q vs %q", got, key)
	}

	close(exec.release)
	deadline := time.Now().Add(5 * time.Second)
	for {
		r, err := db.Run(ctx, id)
		if err != nil {
			t.Fatalf("db.Run: %v", err)
		}
		if r.Status != "running" {
			if r.Status != "success" {
				t.Fatalf("run status = %q, want success (error=%q)", r.Status, r.Error)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("执行结束后 run 仍未收尾")
		}
		time.Sleep(10 * time.Millisecond)
	}

	// execute() 收尾后锁必须已释放
	for i := 0; i < 100; i++ {
		if m.TryLock(key) {
			m.Unlock(key)
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("执行结束后锁未释放（defer Unlock 应放在 goroutine 内）")
}

func TestRunTaskRejectsReentrantManual(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })

	exec := &blockingExec{started: make(chan struct{}), release: make(chan struct{})}
	m := New(db, exec, notify.New(db))
	defer m.Stop()

	task := store.Task{ID: 2, Name: "停止 demo", Kind: "compose_stop", Target: "demo", Cron: "0 3 * * *", TZ: "Asia/Shanghai", Enabled: true, Options: "{}"}
	if _, err := m.RunTask(ctx, task, "manual"); err != nil {
		t.Fatalf("第一次 RunTask: %v", err)
	}
	<-exec.started
	if _, err := m.RunTask(ctx, task, "manual"); err == nil {
		t.Fatal("同一资源重入应被拒绝")
	} else if !strings.Contains(err.Error(), "拒绝重入") {
		t.Fatalf("错误信息 = %q", err)
	}
	close(exec.release)
}
