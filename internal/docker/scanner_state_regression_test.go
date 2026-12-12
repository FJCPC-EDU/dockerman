package docker

import "testing"

func TestScannerStateDoesNotAliasTrackedFlag(t *testing.T) {
	tracked := false
	s := NewUpdateScanner(nil, nil)
	s.state.Results = []ImageUpdateResult{{Ref: "docker.io/library/alpine:latest", Tracked: &tracked}}
	copy := s.State()
	*copy.Results[0].Tracked = true
	if *s.State().Results[0].Tracked {
		t.Fatal("State exposed the live tracked flag to its caller")
	}
}
