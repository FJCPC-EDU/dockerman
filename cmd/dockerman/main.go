package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"dockerman/internal/api"
	"dockerman/internal/engine"
	"dockerman/internal/store"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "监听地址")
	engineHost := flag.String("engine", "", "Docker 引擎地址(tcp://host:port 或 unix://路径)")
	webDir := flag.String("web", "", "前端产物目录,为空则自动探测 ./web/dist")
	dataDir := flag.String("data", "data", "应用数据目录")
	flag.Parse()

	if *webDir == "" {
		*webDir = "web/dist"
	}
	eng, err := engine.New(*engineHost)
	if err != nil {
		log.Fatalf("引擎配置错误: %v", err)
	}
	st, err := store.Open(*dataDir)
	if err != nil {
		log.Fatalf("数据目录初始化失败: %v", err)
	}
	srv := &api.Server{Engine: eng, Store: st}
	if info, err := os.Stat(*webDir); err == nil && info.IsDir() {
		srv.Web = http.Dir(filepath.Clean(*webDir))
		log.Printf("已加载前端产物: %s", *webDir)
	} else {
		log.Printf("未找到前端产物 %s,仅提供接口", *webDir)
	}

	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	go func() {
		log.Printf("Dockerman 已启动: http://%s (引擎: %s)", *addr, eng.Host)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("服务启动失败: %v", err)
		}
	}()

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)
	<-stop
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := httpServer.Shutdown(ctx); err != nil {
		fmt.Fprintln(os.Stderr, "关闭超时:", err)
	}
	log.Println("已停止")
}
