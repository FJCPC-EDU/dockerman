package store

import (
	"context"
	"log"
	"time"
)

const (
	maxRuns    = 2000
	maxAudits  = 5000
	maxSamples = 2880 // 48h @ 1/min
	maxLogRun  = 256 * 1024
)

// StartCleaner bounds historical rows so /data never grows without limit.
func (d *DB) StartCleaner(ctx context.Context) {
	go func() {
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				d.prune()
			}
		}
	}()
	d.prune()
}

func (d *DB) prune() {
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, job := range []struct {
		q     string
		limit int
	}{
		{`DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT ?)`, maxRuns},
		{`DELETE FROM audits WHERE id NOT IN (SELECT id FROM audits ORDER BY id DESC LIMIT ?)`, maxAudits},
		{`DELETE FROM samples WHERE id NOT IN (SELECT id FROM samples ORDER BY id DESC LIMIT ?)`, maxSamples},
	} {
		if _, err := d.sql.Exec(job.q, job.limit); err != nil {
			log.Printf("prune: %v", err)
		}
	}
	_, _ = d.sql.Exec(`DELETE FROM sessions WHERE expires < ?`, time.Now().Add(-time.Hour).Unix())
}

// TruncateLog enforces bounded log storage on write.
func TruncateLog(s string) string {
	if len(s) <= maxLogRun {
		return s
	}
	const marker = "…[较早日志已截断]\n"
	return marker + s[len(s)-(maxLogRun-len(marker)):]
}
