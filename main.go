package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"dockerman/internal/api"
	"dockerman/internal/auth"
	"dockerman/internal/compose"
	"dockerman/internal/docker"
	"dockerman/internal/frontend"
	"dockerman/internal/notify"
	"dockerman/internal/ops"
	"dockerman/internal/store"
)

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--self-update" {
		if err := docker.RunSelfUpdate(os.Args[2:]); err != nil {
			log.Fatal(err)
		}
		return
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	tz := env("TZ", "Asia/Shanghai")
	if loc, err := time.LoadLocation(tz); err == nil {
		time.Local = loc
	}
	dataDir := env("DOCKERMAN_DATA_DIR", "/data")
	composeRoot := env("DOCKERMAN_COMPOSE_ROOT", "/opt/stacks")
	addr := env("DOCKERMAN_ADDR", ":10001")
	secure := strings.EqualFold(env("DOCKERMAN_SECURE_COOKIES", "0"), "1") ||
		strings.EqualFold(env("DOCKERMAN_SECURE_COOKIES", "0"), "true")

	if err := os.MkdirAll(dataDir, 0755); err != nil {
		log.Fatalf("创建数据目录失败：%v", err)
	}

	db, err := store.Open(dataDir)
	if err != nil {
		log.Fatalf("打开数据库失败：%v", err)
	}
	defer db.Close()

	// One-time bootstrap token only while no admin exists.
	if has, err := db.HasAdmin(ctx); err == nil && !has {
		token, err := auth.BootstrapToken(dataDir)
		if err != nil {
			log.Fatalf("生成一次性初始化令牌失败：%v", err)
		}
		log.Printf("==== dockerman 首次启动 ====")
		log.Printf("一次性初始化令牌（也可读取 %s/bootstrap-token）：%s", dataDir, token)
		log.Printf("请在 Web 初始化页面用该令牌创建管理员；成功后令牌文件会被删除。")
	}

	cm, err := compose.NewWithStore(composeRoot, db)
	if err != nil {
		log.Fatalf("初始化 Compose 根目录失败：%v", err)
	}
	dm := docker.New()
	defer dm.Close()
	om := ops.New(db)
	defer om.Stop()
	nm := notify.New(db)
	au := auth.New(db, dataDir, secure)
	srv := api.New(db, dm, cm, om, nm, au)

	mux := http.NewServeMux()
	srv.Routes(mux)
	mux.Handle("/", frontend.Handler())

	// Real samples only: never fabricate data when Docker is unreachable.
	go func() {
		sample := func() {
			sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
			defer cancel()
			agg := dm.AggregateStats(sctx)
			if !agg.Available || agg.CPUPercent == nil || agg.MemBytes == nil {
				return
			}
			var cpu, mem float64
			if agg.CPUPercent != nil {
				cpu = *agg.CPUPercent
			}
			if agg.MemBytes != nil {
				mem = float64(*agg.MemBytes)
			}
			running := 0
			if rows, err := dm.ListContainers(sctx); err == nil {
				for _, c := range rows {
					if c.State == "running" {
						running++
					}
				}
			}
			db.AddSample(sctx, store.Sample{
				At: time.Now().Unix(), Running: running, CPU: cpu, Mem: mem,
				NetRX: float64(agg.NetRX), NetTX: float64(agg.NetTX),
				IOR: float64(agg.IORead), IOW: float64(agg.IOWrite),
			})
		}
		sample()
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				sample()
			}
		}
	}()

	dm.MonitorEvents(ctx, func(e docker.EventRow) {
		status := "success"
		switch e.Action {
		case "die", "oom", "kill", "health_status: unhealthy":
			status = "failure"
		}
		nm.Event(ctx, "container", e.Name, status,
			fmt.Sprintf("容器事件 type=%s action=%s", e.Type, e.Action))
	})

	db.StartCleaner(ctx)
	srv.StartTasks()
	defer srv.StopTasks()

	httpServer := &http.Server{
		Addr:              addr,
		Handler:           mux,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	go func() {
		log.Printf("dockerman 已启动：http://%s （数据目录 %s，Compose 根目录 %s）", addr, dataDir, cm.Root)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Printf("HTTP 服务异常：%v", err)
			stop()
		}
	}()

	<-ctx.Done()
	log.Printf("正在优雅退出…")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
}
