package store

import (
	"bytes"
	"context"
	"sync"
	"time"

	"dockerman/internal/common"
)

// RunLog keeps a live tail and publishes at most one changed snapshot per tick.
// The owner must call Finish even when the execution context was canceled.
type RunLog struct {
	db            *DB
	id            int64
	mu            sync.Mutex
	tail          bytes.Buffer
	dirty, closed bool
	stop, done    chan struct{}
}

func (d *DB) NewRunLog(id int64) *RunLog {
	l := &RunLog{db: d, id: id, stop: make(chan struct{}), done: make(chan struct{})}
	go l.publish()
	return l
}

func (l *RunLog) Emit(s string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.closed {
		return
	}
	line := common.Redact(s)
	if len(line) > maxLogRun {
		line = line[len(line)-maxLogRun:]
	}
	// Including the newline, retain one extra byte to signal truncation.
	if excess := l.tail.Len() + len(line) - maxLogRun; excess > 0 {
		l.tail.Next(excess)
	}
	l.tail.WriteString(line)
	l.tail.WriteByte('\n')
	l.dirty = true
}

func (l *RunLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return TruncateLog(l.tail.String())
}

func (l *RunLog) publish() {
	defer close(l.done)
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case <-l.stop:
			return
		case <-ticker.C:
			l.mu.Lock()
			if !l.dirty || l.closed {
				l.mu.Unlock()
				continue
			}
			text := TruncateLog(l.tail.String())
			l.dirty = false
			l.mu.Unlock()
			l.db.AppendRunLog(context.Background(), l.id, text)
		}
	}
}

// Finish waits for any in-flight snapshot before committing the final tail and status together.
func (l *RunLog) Finish(status, errText string) string {
	l.mu.Lock()
	l.closed = true
	close(l.stop)
	l.mu.Unlock()
	<-l.done
	text := l.String()
	l.db.FinishRun(context.Background(), l.id, status, errText, text)
	return text
}
