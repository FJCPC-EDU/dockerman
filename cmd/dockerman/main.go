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
	"dockerman/internal/project"
	"dockerman/internal/store"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:8080", "监听地址")
	engineHost := flag.String("engine", "", "Docker 引擎地址(tcp://host:port 或 unix://路径)")
	webDir := flag.String("web", "", "前端产物目录,为空则自动探测 ./web/dist")
	projectRoot := flag.String("project-root", "project", "编排项目根目录:每个子目录放一份 compose 即一个项目")
	dataDir := flag.String("data", "data", "应用数据目录(导航条目等)")
	flag.Parse()

	if *webDir == "" {
		*webDir = "web/dist"
	}
	// 相对路径以可执行文件所在目录为基准解析(避免 cwd 不同导致找不到资源)
	if exe, err := os.Executable(); err == nil {
		基准 := filepath.Dir(exe)
		for _, p := range []*string{webDir, projectRoot, dataDir} {
			if *p != "" && !filepath.IsAbs(*p) {
				if _, err := os.Stat(*p); err != nil {
					*p = filepath.Join(基准, *p)
				}
			}
		}
	}
	eng, err := engine.New(*engineHost)
	if err != nil {
		log.Fatalf("引擎配置错误: %v", err)
	}
	projects, err := project.New(*projectRoot)
	if err != nil {
		log.Fatalf("项目根目录初始化失败: %v", err)
	}
	st, err := store.Open(*dataDir)
	if err != nil {
		log.Fatalf("数据目录初始化失败: %v", err)
	}
	srv := &api.Server{Engine: eng, Projects: projects, Store: st, DataDir: *dataDir}
	srv.StartScheduler(context.Background())
	srv.StartMetricsSampler(context.Background())
	// -web 常用相对路径;进程 cwd 不一定是项目根目录,补一次基于可执行文件目录的回退
	web候选 := []string{*webDir}
	if !filepath.IsAbs(*webDir) {
		if exe, err := os.Executable(); err == nil {
			web候选 = append(web候选, filepath.Join(filepath.Dir(exe), *webDir))
		}
	}
	for _, dir := range web候选 {
		if info, err := os.Stat(dir); err == nil && info.IsDir() {
			srv.Web = http.Dir(filepath.Clean(dir))
			log.Printf("已加载前端产物: %s", dir)
			break
		}
	}
	if srv.Web == nil {
		log.Printf("未找到前端产物 %s,仅提供接口", *webDir)
	}

	httpServer := &http.Server{
		Addr:              *addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       90 * time.Second,
	}
	go func() {
		log.Printf("Dockerman 已启动: http://%s (引擎: %s, 项目目录: %s)", *addr, eng.Host, projects.Root)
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
