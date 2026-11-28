package services

import (
	"context"
	"runtime"
	"testing"
	"time"
)

func TestPing(t *testing.T) {
	fixed := time.Date(2026, 11, 28, 12, 0, 0, 0, time.UTC)
	s := &PingService{now: func() time.Time { return fixed }}

	got := s.Ping(context.Background())

	if got.App != "Soniae" || got.Version != AppVersion {
		t.Fatalf("unexpected identity: %+v", got)
	}
	if got.GoVersion != runtime.Version() {
		t.Errorf("GoVersion = %q, want %q", got.GoVersion, runtime.Version())
	}
	if !got.Time.Equal(fixed) {
		t.Errorf("Time = %v, want %v", got.Time, fixed)
	}
}
