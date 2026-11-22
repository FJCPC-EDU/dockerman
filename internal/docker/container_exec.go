package docker

import (
	"context"
	"fmt"
	"time"

	"dockerman/internal/common"

	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/pkg/stdcopy"
)

type ContainerExecResult struct {
	Output   string `json:"output"`
	ExitCode int    `json:"exit_code"`
	TimedOut bool   `json:"timed_out"`
}

// RunContainerExec runs one shell command through docker exec. The command is
// intentionally passed to /bin/sh -lc so pipes and redirection work. Containers
// without a shell simply return docker's exec error.
func (m *Manager) RunContainerExec(ctx context.Context, id, command string, timeoutSec int) (ContainerExecResult, error) {
	c, err := m.raw()
	if err != nil {
		return ContainerExecResult{}, err
	}
	if timeoutSec <= 0 {
		timeoutSec = 60
	}
	if timeoutSec > 600 {
		timeoutSec = 600
	}
	created, err := c.ContainerExecCreate(ctx, id, container.ExecOptions{
		Cmd:          []string{"/bin/sh", "-lc", command},
		AttachStdout: true,
		AttachStderr: true,
		Tty:          false,
	})
	if err != nil {
		return ContainerExecResult{}, err
	}
	resp, err := c.ContainerExecAttach(ctx, created.ID, container.ExecStartOptions{Tty: false})
	if err != nil {
		return ContainerExecResult{}, err
	}
	defer resp.Close()

	var out common.BoundedLog
	readDone := make(chan error, 1)
	go func() {
		_, err := stdcopy.StdCopy(&out, &out, resp.Reader)
		readDone <- err
	}()

	timedOut := false
	select {
	case err = <-readDone:
		if err != nil {
			return ContainerExecResult{}, err
		}
	case <-time.After(time.Duration(timeoutSec) * time.Second):
		timedOut = true
		resp.Close()
		// Closing the attach connection unblocks StdCopy; wait so the bounded
		// buffer is never read while the copy goroutine still writes to it.
		<-readDone
	}

	inspect, inspectErr := c.ContainerExecInspect(ctx, created.ID)
	if inspectErr != nil && !timedOut {
		return ContainerExecResult{}, inspectErr
	}
	output := out.String()
	if timedOut {
		output += fmt.Sprintf("\n[命令超过 %d 秒仍未结束，连接已断开]", timeoutSec)
	}
	return ContainerExecResult{Output: output, ExitCode: inspect.ExitCode, TimedOut: timedOut}, nil
}
