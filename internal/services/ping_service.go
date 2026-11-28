// Package services exposes the Go API consumed by the React frontend.
//
// The exported methods of every service registered in main.go become
// TypeScript bindings via `wails3 generate bindings -ts` (see Taskfile.yml,
// task gen). Services stay thin and delegate to the internal packages.
package services

import (
	"context"
	"runtime"
	"time"
)

// AppVersion is the application version shown in the UI. Keep it aligned
// with build/config.yml (info.version) and frontend/package.json.
const AppVersion = "0.1.0"

// PingResult is the answer of PingService.Ping.
type PingResult struct {
	App       string    `json:"app"`
	Version   string    `json:"version"`
	GoVersion string    `json:"goVersion"`
	Platform  string    `json:"platform"`
	Time      time.Time `json:"time"`
}

// PingService is the M0 smoke-test service: it proves that bindings are
// generated and callable from the frontend.
type PingService struct {
	now func() time.Time
}

// NewPingService returns a PingService that uses the wall clock.
func NewPingService() *PingService {
	return &PingService{now: time.Now}
}

// Ping returns static information about the running backend.
func (s *PingService) Ping(_ context.Context) PingResult {
	return PingResult{
		App:       "Soniae",
		Version:   AppVersion,
		GoVersion: runtime.Version(),
		Platform:  runtime.GOOS + "/" + runtime.GOARCH,
		Time:      s.now().UTC(),
	}
}
