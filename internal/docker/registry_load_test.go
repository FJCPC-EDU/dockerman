package docker

import (
	"errors"
	"testing"
)

func TestIsDaemonConnectivityError(t *testing.T) {
	cases := []struct {
		msg  string
		want bool
	}{
		{`Error response from daemon: Get "https://registry-1.docker.io/v2/": context deadline exceeded`, true},
		{`Client.Timeout exceeded while awaiting headers`, true},
		{`dial tcp 1.2.3.4:443: i/o timeout`, true},
		{`lookup registry-1.docker.io: no such host`, true},
		{`connect: connection refused`, true},
		{`net/http: TLS handshake timeout`, true},
		{`manifest unknown: requested tag does not exist`, false},
		{`unauthorized: authentication required`, false},
		{`manifest config verification failed`, false},
		{``, false},
	}
	for _, tc := range cases {
		var err error
		if tc.msg != "" {
			err = errors.New(tc.msg)
		}
		if got := isDaemonConnectivityError(err); got != tc.want {
			t.Errorf("isDaemonConnectivityError(%q) = %v, want %v", tc.msg, got, tc.want)
		}
	}
	if isDaemonConnectivityError(nil) {
		t.Fatal("nil error must not be treated as connectivity error")
	}
}
