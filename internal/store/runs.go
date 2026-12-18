package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

type Task struct {
	ID        int64  `json:"id"`
	Name      string `json:"name"`
	Kind      string `json:"kind"`
	Target    string `json:"target"`
	Cron      string `json:"cron"`
	TZ        string `json:"tz"`
	Enabled   bool   `json:"enabled"`
	Options   string `json:"options"`
	CreatedAt int64  `json:"created_at"`
}

type Run struct {
	ID       int64  `json:"id"`
	TaskID   *int64 `json:"task_id"`
	Source   string `json:"source"`
	Kind     string `json:"kind"`
	Target   string `json:"target"`
	Status   string `json:"status"`
	Started  int64  `json:"started"`
	Finished *int64 `json:"finished"`
	Error    string `json:"error"`
	Log      string `json:"log"`
}

func (d *DB) Tasks(ctx context.Context) ([]Task, error) {
	rows, err := d.sql.QueryContext(ctx, `SELECT id,name,kind,target,cron,tz,enabled,options,created_at FROM tasks ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Task{}
	for rows.Next() {
		var t Task
		var en int
		if err := rows.Scan(&t.ID, &t.Name, &t.Kind, &t.Target, &t.Cron, &t.TZ, &en, &t.Options, &t.CreatedAt); err != nil {
			return nil, err
		}
		t.Enabled = en != 0
		out = append(out, t)
	}
	return out, rows.Err()
}

func (d *DB) Task(ctx context.Context, id int64) (Task, error) {
	var t Task
	var en int
	err := d.sql.QueryRowContext(ctx, `SELECT id,name,kind,target,cron,tz,enabled,options,created_at FROM tasks WHERE id=?`, id).
		Scan(&t.ID, &t.Name, &t.Kind, &t.Target, &t.Cron, &t.TZ, &en, &t.Options, &t.CreatedAt)
	t.Enabled = en != 0
	return t, err
}

func (d *DB) SaveTask(ctx context.Context, t *Task) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	en := 0
	if t.Enabled {
		en = 1
	}
	if !json.Valid([]byte(t.Options)) {
		return errors.New("options 必须是合法 JSON")
	}
	if t.ID == 0 {
		t.CreatedAt = time.Now().Unix()
		res, err := d.sql.ExecContext(ctx, `INSERT INTO tasks(name,kind,target,cron,tz,enabled,options,created_at) VALUES(?,?,?,?,?,?,?,?)`,
			t.Name, t.Kind, t.Target, t.Cron, t.TZ, en, t.Options, t.CreatedAt)
		if err != nil {
			return err
		}
		t.ID, _ = res.LastInsertId()
		return nil
	}
	_, err := d.sql.ExecContext(ctx, `UPDATE tasks SET name=?,kind=?,target=?,cron=?,tz=?,enabled=?,options=? WHERE id=?`,
		t.Name, t.Kind, t.Target, t.Cron, t.TZ, en, t.Options, t.ID)
	return err
}

func (d *DB) DeleteTask(ctx context.Context, id int64) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, err := d.sql.ExecContext(ctx, `DELETE FROM tasks WHERE id=?`, id)
	return err
}

func (d *DB) StartRun(ctx context.Context, r *Run) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	r.Started = time.Now().Unix()
	res, err := d.sql.ExecContext(ctx, `INSERT INTO runs(task_id,source,kind,target,status,started,error,log) VALUES(?,?,?,?,?,?,?,?)`,
		r.TaskID, r.Source, r.Kind, r.Target, "running", r.Started, "", "")
	if err != nil {
		return err
	}
	r.ID, _ = res.LastInsertId()
	return nil
}

func (d *DB) FinishRun(ctx context.Context, id int64, status, errText, logText string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	now := time.Now().Unix()
	_, _ = d.sql.ExecContext(ctx, `UPDATE runs SET status=?,finished=?,error=?,log=? WHERE id=?`, status, now, errText, TruncateLog(logText), id)
}

// AppendRunLog publishes a bounded snapshot only while the run is active.
func (d *DB) AppendRunLog(ctx context.Context, id int64, text string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	_, _ = d.sql.ExecContext(ctx, `UPDATE runs SET log=? WHERE id=? AND status='running'`, TruncateLog(text), id)
}

// InterruptRunning marks orphaned executions after a crash as "interrupted" (never success).
func (d *DB) InterruptRunning(ctx context.Context) (int64, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	res, err := d.sql.ExecContext(ctx, `UPDATE runs SET status='interrupted',finished=?,error='应用重启，执行结果待人工核对' WHERE status='running'`, time.Now().Unix())
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (d *DB) Run(ctx context.Context, id int64) (Run, error) {
	var r Run
	var fin sql.NullInt64
	err := d.sql.QueryRowContext(ctx, `SELECT id,task_id,source,kind,target,status,started,finished,error,log FROM runs WHERE id=?`, id).
		Scan(&r.ID, &r.TaskID, &r.Source, &r.Kind, &r.Target, &r.Status, &r.Started, &fin, &r.Error, &r.Log)
	if fin.Valid {
		r.Finished = &fin.Int64
	}
	return r, err
}

func (d *DB) Runs(ctx context.Context, taskID int64, limit int) ([]Run, error) {
	q := `SELECT id,task_id,source,kind,target,status,started,finished,error,log FROM runs`
	var args []any
	if taskID > 0 {
		q += ` WHERE task_id=?`
		args = append(args, taskID)
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := d.sql.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Run{}
	for rows.Next() {
		var r Run
		var fin sql.NullInt64
		if err := rows.Scan(&r.ID, &r.TaskID, &r.Source, &r.Kind, &r.Target, &r.Status, &r.Started, &fin, &r.Error, &r.Log); err != nil {
			return nil, err
		}
		if fin.Valid {
			r.Finished = &fin.Int64
		}
		out = append(out, r)
	}
	return out, rows.Err()
}
