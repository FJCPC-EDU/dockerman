package ops

import (
	"context"
	"dockerman/internal/store"
	"fmt"
	"strings"
	"sync"
	"testing"
)

func TestConcurrentEmitAndStop(t *testing.T) {
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	m := New(db)
	defer m.Stop()
	id, err := m.Start(context.Background(), "test", "fixture", func(_ context.Context, emit func(string)) error {
		var wg sync.WaitGroup
		for i := 0; i < 20; i++ {
			wg.Add(1)
			go func(i int) { defer wg.Done(); emit(fmt.Sprintf("line-%d", i)) }(i)
		}
		wg.Wait()
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	m.workers.Wait()
	r, err := db.Run(context.Background(), id)
	if err != nil || r.Status != "success" {
		t.Fatalf("%+v %v", r, err)
	}
	for i := 0; i < 20; i++ {
		if !strings.Contains(r.Log, fmt.Sprintf("line-%d\n", i)) {
			t.Fatal("lost concurrent log", i)
		}
	}
	if err := m.Cancel(id); err == nil {
		t.Fatal("finished run canceled")
	}
	started := make(chan struct{})
	id, err = m.Start(context.Background(), "test", "cancel", func(ctx context.Context, emit func(string)) error {
		emit("live")
		close(started)
		<-ctx.Done()
		emit("last line")
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	<-started
	if live, ok := m.Get(id); !ok || live.Log != "live\n" {
		t.Fatal("live log not immediately visible")
	}
	m.Stop()
	r, err = db.Run(context.Background(), id)
	if err != nil || r.Status != "canceled" || !strings.HasPrefix(r.Log, "live\nlast line\n") || !strings.Contains(r.Log, "取消") {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := m.Start(context.Background(), "test", "closed", func(context.Context, func(string)) error { return nil }); err == nil {
		t.Fatal("closed manager accepted work")
	}
}
