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
	id, err = m.Start(context.Background(), "test", "cancel", func(ctx context.Context, _ func(string)) error { close(started); <-ctx.Done(); return nil })
	if err != nil {
		t.Fatal(err)
	}
	<-started
	m.Stop()
	r, err = db.Run(context.Background(), id)
	if err != nil || r.Status != "canceled" {
		t.Fatalf("%+v %v", r, err)
	}
	if _, err := m.Start(context.Background(), "test", "closed", func(context.Context, func(string)) error { return nil }); err == nil {
		t.Fatal("closed manager accepted work")
	}
}
