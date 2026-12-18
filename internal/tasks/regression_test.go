package tasks

import (
	"context"
	"dockerman/internal/notify"
	"dockerman/internal/store"
	"sync"
	"testing"
	"time"
)

func TestCronSundayAndRestrictedDayOR(t *testing.T) {
	f, err := Parse("0 0 * * 7")
	if err != nil || !f[4].values[0] {
		t.Fatalf("Sunday 7: %v", err)
	}
	for _, expr := range []string{"1x * * * *", "1-5junk * * * *", "*/9223372036854775807 * * * *"} {
		_, err := Parse(expr)
		if expr[0] != '*' && err == nil {
			t.Fatalf("bad integer accepted: %s", expr)
		}
	}
	after := time.Date(2026, 3, 10, 10, 0, 0, 0, time.UTC)
	next, ok := Next("0 0 1 * 0", "UTC", after)
	if !ok || !next.Equal(time.Date(2026, 3, 15, 0, 0, 0, 0, time.UTC)) {
		t.Fatalf("DOM/DOW must be OR: %s %v", next, ok)
	}
	if LockKey("cleanup", "a") != LockKey("cleanup", "b") {
		t.Fatal("cleanup operations overlap")
	}
}

type cancelExec struct{ started chan struct{} }

func (e cancelExec) Execute(ctx context.Context, _ int64, _, _, _ string, emit func(string)) error {
	emit("waiting")
	close(e.started)
	<-ctx.Done()
	emit("stopped")
	return ctx.Err()
}
func TestCancelAndStopWaitForFinishedRecord(t *testing.T) {
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	task := store.Task{Name: "cancel", Kind: "container_restart", Target: "test", Cron: "* * * * *", TZ: "UTC", Options: "{}"}
	if err := db.SaveTask(context.Background(), &task); err != nil {
		t.Fatal(err)
	}
	exec := cancelExec{make(chan struct{})}
	m := New(db, exec, notify.New(db))
	defer m.Stop()
	id, err := m.RunTask(context.Background(), task, "manual")
	if err != nil {
		t.Fatal(err)
	}
	<-exec.started
	if err := m.Cancel(id); err != nil {
		t.Fatal(err)
	}
	m.Stop()
	r, err := db.Run(context.Background(), id)
	if err != nil || r.Status != "canceled" {
		t.Fatalf("record=%+v err=%v", r, err)
	}
	if _, err := m.RunTask(context.Background(), task, "manual"); err == nil {
		t.Fatal("stopped scheduler accepted a run")
	}
}
func TestReloadSharesSparseCronComputation(t *testing.T) {
	first := time.Date(2026, 3, 10, 10, 0, 0, 0, time.UTC)
	s := schedule{cron: "0 0 29 2 *", tz: "UTC"}
	cache := make(scheduleTimes)
	next := cache.next(s, first)
	if next.IsZero() || cache.next(s, first.Add(time.Second)) != next {
		t.Fatal("sparse cron result should be reused while still upcoming")
	}
	if got := cache.next(s, next); got.IsZero() || !got.After(next) {
		t.Fatalf("expired schedule should advance without catch-up: got %v after %v", got, next)
	}
}

func BenchmarkNextSparseCron(b *testing.B) {
	after := time.Date(2026, 3, 10, 10, 0, 0, 0, time.UTC)
	b.ReportAllocs()
	for i := 0; i < b.N; i++ {
		if _, ok := Next("0 0 29 2 *", "UTC", after); !ok {
			b.Fatal("no next occurrence")
		}
	}
}

func TestConcurrentManagersReloadAreIndependent(t *testing.T) {
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	task := store.Task{Name: "timer", Kind: "image_pull", Target: "example:latest", Cron: "* * * * *", TZ: "UTC", Enabled: true, Options: "{}"}
	if err := db.SaveTask(context.Background(), &task); err != nil {
		t.Fatal(err)
	}
	a, b := New(db, nil, nil), New(db, nil, nil)
	defer a.Stop()
	defer b.Stop()
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(2)
		go func() { defer wg.Done(); a.Reload() }()
		go func() { defer wg.Done(); b.Reload() }()
	}
	wg.Wait()
	a.mu.Lock()
	timer := a.timers[task.ID]
	a.mu.Unlock()
	a.Reload()
	a.mu.Lock()
	same := timer == a.timers[task.ID]
	a.mu.Unlock()
	if timer == nil || !same {
		t.Fatal("reload replaced an already armed timer")
	}
}
