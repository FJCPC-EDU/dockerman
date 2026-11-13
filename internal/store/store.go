package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"sync"
	"time"

	_ "modernc.org/sqlite"
)

const cookieName = "dockerman_session"

type DB struct {
	sql *sql.DB
	mu  sync.Mutex // SQLite 单写者；短临界区
	dir string
}

func Open(dir string) (*DB, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	p := filepath.Join(dir, "dockerman.db")
	dsn := fmt.Sprintf("file:%s?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(ON)", filepath.ToSlash(p))
	sqldb, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	sqldb.SetMaxOpenConns(1)
	d := &DB{sql: sqldb, dir: dir}
	if err := d.migrate(); err != nil {
		sqldb.Close()
		return nil, err
	}
	return d, nil
}

func (d *DB) Close() error { return d.sql.Close() }

func (d *DB) migrate() error {
	_, err := d.sql.Exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, csrf TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, cron TEXT NOT NULL, tz TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, options TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY AUTOINCREMENT, task_id INTEGER, source TEXT NOT NULL, kind TEXT NOT NULL, target TEXT NOT NULL, status TEXT NOT NULL, started INTEGER NOT NULL, finished INTEGER, error TEXT, log TEXT);
CREATE TABLE IF NOT EXISTS audits(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, actor TEXT, action TEXT, target TEXT, result TEXT);
CREATE TABLE IF NOT EXISTS samples(id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, running INTEGER, cpu REAL, mem REAL, net_rx REAL, net_tx REAL, io_r REAL, io_w REAL);
CREATE INDEX IF NOT EXISTS idx_runs_started ON runs(started);
CREATE INDEX IF NOT EXISTS idx_samples_at ON samples(at);
CREATE INDEX IF NOT EXISTS idx_audits_at ON audits(at);
`)
	return err
}

// ---- bootstrap ----

func (d *DB) HasAdmin(ctx context.Context) (bool, error) {
	var n int
	err := d.sql.QueryRowContext(ctx, `SELECT COUNT(*) FROM users`).Scan(&n)
	return n > 0, err
}

func (d *DB) CreateAdmin(ctx context.Context, username, hash string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	res, err := d.sql.ExecContext(ctx, `INSERT INTO users(username,password_hash) SELECT ?,? WHERE NOT EXISTS(SELECT 1 FROM users)`, username, hash)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return errors.New("admin already exists")
	}
	return nil
}

func (d *DB) AdminHash(ctx context.Context) (string, error) {
	var h string
	err := d.sql.QueryRowContext(ctx, `SELECT password_hash FROM users LIMIT 1`).Scan(&h)
	return h, err
}

func (d *DB) AdminName(ctx context.Context) (string, error) {
	var name string
	err := d.sql.QueryRowContext(ctx, `SELECT username FROM users LIMIT 1`).Scan(&name)
	return name, err
}

func (d *DB) UpdatePassword(ctx context.Context, hash string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.sql.ExecContext(ctx, `UPDATE users SET password_hash=?`, hash)
	return err
}

// ---- sessions ----

const sessionTTL = 12 * time.Hour

func (d *DB) CreateSession(ctx context.Context, tokenHash, csrf string) (time.Time, error) {
	exp := time.Now().Add(sessionTTL)
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.sql.ExecContext(ctx, `INSERT INTO sessions(token_hash,csrf,expires) VALUES(?,?,?)`, tokenHash, csrf, exp.Unix())
	return exp, err
}

func (d *DB) Session(ctx context.Context, tokenHash string) (csrf string, ok bool, err error) {
	var exp int64
	err = d.sql.QueryRowContext(ctx, `SELECT csrf,expires FROM sessions WHERE token_hash=?`, tokenHash).Scan(&csrf, &exp)
	if errors.Is(err, sql.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	if time.Now().Unix() > exp {
		return "", false, nil
	}
	return csrf, true, nil
}

func (d *DB) DeleteSession(ctx context.Context, tokenHash string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.sql.ExecContext(ctx, `DELETE FROM sessions WHERE token_hash=?`, tokenHash)
	return err
}

func (d *DB) CleanSessions() {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, _ = d.sql.Exec(`DELETE FROM sessions WHERE expires < ?`, time.Now().Add(-time.Hour).Unix())
}

// ---- settings ----

func (d *DB) Setting(ctx context.Context, key string) (string, error) {
	var v string
	err := d.sql.QueryRowContext(ctx, `SELECT value FROM settings WHERE key=?`, key).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return v, err
}

func (d *DB) SetSetting(ctx context.Context, key, value string) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.sql.ExecContext(ctx, `INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, key, value)
	return err
}

func (d *DB) GetJSON(ctx context.Context, key string, out any) error {
	s, err := d.Setting(ctx, key)
	if err != nil || s == "" {
		return err
	}
	return json.Unmarshal([]byte(s), out)
}

func (d *DB) SetJSON(ctx context.Context, key string, v any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return d.SetSetting(ctx, key, string(b))
}

// ---- audits / samples ----

func (d *DB) Audit(ctx context.Context, actor, action, target, result string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if _, err := d.sql.ExecContext(ctx, `INSERT INTO audits(at,actor,action,target,result) VALUES(?,?,?,?,?)`, time.Now().Unix(), actor, action, target, result); err != nil {
		log.Printf("audit insert: %v", err)
	}
}

func (d *DB) Audits(ctx context.Context, limit int) ([]map[string]any, error) {
	rows, err := d.sql.QueryContext(ctx, `SELECT at,actor,action,target,result FROM audits ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var at int64
		var actor, action, target, result string
		if err := rows.Scan(&at, &actor, &action, &target, &result); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{"at": at, "actor": actor, "action": action, "target": target, "result": result})
	}
	return out, rows.Err()
}

func (d *DB) AddSample(ctx context.Context, s Sample) {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, _ = d.sql.ExecContext(ctx, `INSERT INTO samples(at,running,cpu,mem,net_rx,net_tx,io_r,io_w) VALUES(?,?,?,?,?,?,?,?)`, s.At, s.Running, s.CPU, s.Mem, s.NetRX, s.NetTX, s.IOR, s.IOW)
	_, _ = d.sql.ExecContext(ctx, `DELETE FROM samples WHERE at < ?`, time.Now().Add(-48*time.Hour).Unix())
}

type Sample struct {
	At      int64   `json:"at"`
	Running int     `json:"running"`
	CPU     float64 `json:"cpu"`
	Mem     float64 `json:"mem"`
	NetRX   float64 `json:"net_rx"`
	NetTX   float64 `json:"net_tx"`
	IOR     float64 `json:"io_r"`
	IOW     float64 `json:"io_w"`
}

func (d *DB) Samples(ctx context.Context) ([]Sample, error) {
	rows, err := d.sql.QueryContext(ctx, `SELECT at,running,cpu,mem,net_rx,net_tx,io_r,io_w FROM samples ORDER BY at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Sample{}
	for rows.Next() {
		var s Sample
		if err := rows.Scan(&s.At, &s.Running, &s.CPU, &s.Mem, &s.NetRX, &s.NetTX, &s.IOR, &s.IOW); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

const CookieName = cookieName
