// testengine 命令启动内存版 Docker Engine 兼容服务,供本地端到端测试使用。
package main

import (
	"flag"
	"log"
	"net/http"

	"dockerman/internal/testengine"
)

func main() {
	addr := flag.String("addr", "127.0.0.1:2375", "监听地址")
	flag.Parse()
	state := testengine.NewState()
	state.Seed()
	log.Printf("测试引擎已启动: http://%s (预置 2 容器 / 2 镜像 / 1 卷 / 1 网络)", *addr)
	if err := http.ListenAndServe(*addr, state); err != nil {
		log.Fatalf("启动失败: %v", err)
	}
	log.Println("已停止")
}
