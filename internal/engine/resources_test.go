package engine

import "testing"

func TestTrimDockerStream(t *testing.T) {
	// 两个帧:stdout "hello"、stderr "oops"
	frames := append([]byte{1, 0, 0, 0, 0, 0, 0, 5}, []byte("hello")...)
	frames = append(frames, []byte{2, 0, 0, 0, 0, 0, 0, 4}...)
	frames = append(frames, []byte("oops")...)
	if got := string(trimDockerStream(frames)); got != "hellooops" {
		t.Fatalf("帧解析错误: %q", got)
	}
	// 纯文本(首字节恰好是 1,长度字段恰好合法)不应被误解析
	plain := []byte("hello world, this is a plain log line\n")
	if got := string(trimDockerStream(plain)); got != string(plain) {
		t.Fatalf("纯文本被误解析: %q", got)
	}
	// 半截帧应原样返回
	partial := []byte{1, 0, 0, 0, 0, 0, 0, 9, 'a', 'b'}
	if got := string(trimDockerStream(partial)); got != string(partial) {
		t.Fatalf("半截帧未原样返回: %q", got)
	}
}
