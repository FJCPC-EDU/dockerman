package docker

import (
	"context"
	"testing"
	"time"
)

// A pull reserves one gate unit, a scan reserves the whole budget: different projects can pull
// up to the budget in parallel, but no scan slips in while any pull is running.
func TestWeightedGateAllowsParallelPullsAndExcludesScan(t *testing.T) {
	g := newWeightedGate(3)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		if err := g.acquire(ctx, 1, false); err != nil {
			t.Fatalf("pull %d should fit the budget: %v", i, err)
		}
	}
	if err := g.acquire(ctx, 1, false); err != errPullBudgetBusy {
		t.Fatalf("pull beyond budget should fail fast, got %v", err)
	}
	if err := g.acquire(ctx, g.capacity(), false); err == nil {
		t.Fatal("scan acquired the budget while pulls were active")
	}
	g.release(1) // two pulls still running: scan still cannot take the whole budget
	if err := g.acquire(ctx, g.capacity(), false); err == nil {
		t.Fatal("scan acquired while two pulls still running")
	}
	waiting := make(chan error, 1)
	go func() { waiting <- g.acquire(ctx, g.capacity(), true) }()
	select {
	case <-waiting:
		t.Fatal("blocking scan acquired before the budget was free")
	case <-time.After(50 * time.Millisecond):
	}
	g.release(1)
	g.release(1) // budget now empty
	select {
	case err := <-waiting:
		if err != nil {
			t.Fatalf("scan should acquire once pulls finish: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("scan never acquired after the budget was freed")
	}
	g.release(g.capacity())
}

func TestWeightedGateContextCancelWhileWaiting(t *testing.T) {
	g := newWeightedGate(1)
	if err := g.acquire(context.Background(), 1, false); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := g.acquire(ctx, 1, true); err == nil {
		t.Fatal("cancelled waiter acquired the gate")
	}
	g.release(1)
}

// Same image reference serialises; different references run concurrently.
func TestKeyedMutexSameRefSerialisesOthersParallel(t *testing.T) {
	k := &keyedMutex{}
	ctx := context.Background()
	if err := k.lock(ctx, "ref-a"); err != nil {
		t.Fatal(err)
	}
	acquired := make(chan struct{})
	go func() {
		if err := k.lock(ctx, "ref-a"); err != nil {
			t.Errorf("second same-ref lock failed: %v", err)
			return
		}
		acquired <- struct{}{}
		k.unlock("ref-a")
	}()
	select {
	case <-acquired:
		t.Fatal("same reference was pulled concurrently")
	case <-time.After(50 * time.Millisecond):
	}
	otherDone := make(chan struct{})
	go func() { _ = k.lock(ctx, "ref-b"); k.unlock("ref-b"); close(otherDone) }()
	select {
	case <-otherDone:
	case <-time.After(time.Second):
		t.Fatal("different reference was blocked behind ref-a")
	}
	k.unlock("ref-a")
	select {
	case <-acquired:
	case <-time.After(time.Second):
		t.Fatal("same reference never unblocked after release")
	}
}

// beginWork wiring: two pull works coexist, a scan is refused/queued, and Stop cancels them all.
func TestBeginWorkParallelPullsScanExclusiveAndStop(t *testing.T) {
	s := &UpdateScanner{
		gate:     newWeightedGate(2),
		pullRefs: &keyedMutex{},
		works:    map[*activeWork]struct{}{},
		wake:     make(chan struct{}, 1),
	}
	ctx := context.Background()
	// Each simulated pull owns its work and returns when Stop cancels its context, exactly like
	// pullImage's deferred finish.
	runPull := func() (chan struct{}, chan struct{}) {
		started, done := make(chan struct{}), make(chan struct{})
		go func() {
			workCtx, finish, err := s.beginWork(ctx, false, true)
			if err != nil {
				t.Errorf("pull begin failed: %v", err)
				close(started)
				return
			}
			close(started)
			<-workCtx.Done()
			finish()
			close(done)
		}()
		return started, done
	}
	st1, d1 := runPull()
	<-st1
	st2, d2 := runPull()
	<-st2
	if _, _, err := s.beginWork(ctx, true, false); err == nil {
		t.Fatal("scan started while pulls were active")
	}
	waiting := make(chan error, 1)
	go func() {
		_, finish, err := s.beginWork(ctx, true, true)
		if err == nil {
			finish()
		}
		waiting <- err
	}()
	select {
	case <-waiting:
		t.Fatal("scan did not wait for the pull budget")
	case <-time.After(50 * time.Millisecond):
	}

	// Stop must cancel every in-flight work and not return before they finish.
	stopped := make(chan struct{})
	go func() { s.Stop(); close(stopped) }()
	select {
	case <-stopped:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop did not cancel/wait for active works")
	}
	<-d1
	<-d2
	select {
	case err := <-waiting:
		if err == nil {
			t.Fatal("a scan acquired after Stop")
		}
	case <-time.After(time.Second):
		t.Fatal("queued scan never returned after Stop")
	}
	if len(s.works) != 0 {
		t.Fatalf("Stop left %d active works", len(s.works))
	}
}

func TestMaxConcurrentPullsConfigurable(t *testing.T) {
	t.Setenv("DOCKERMAN_MAX_CONCURRENT_PULLS", "")
	if got := maxConcurrentPulls(); got != defaultMaxConcurrentPulls {
		t.Fatalf("default budget = %d", got)
	}
	t.Setenv("DOCKERMAN_MAX_CONCURRENT_PULLS", "6")
	if got := maxConcurrentPulls(); got != 6 {
		t.Fatalf("configured budget = %d", got)
	}
	t.Setenv("DOCKERMAN_MAX_CONCURRENT_PULLS", "999")
	if got := maxConcurrentPulls(); got != maxConcurrentPullsCeiling {
		t.Fatalf("ceiling clamp = %d", got)
	}
	t.Setenv("DOCKERMAN_MAX_CONCURRENT_PULLS", "0")
	if got := maxConcurrentPulls(); got != defaultMaxConcurrentPulls {
		t.Fatalf("invalid value should fall back, got %d", got)
	}
}
