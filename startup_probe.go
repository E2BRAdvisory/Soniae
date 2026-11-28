package main

import (
	"fmt"
	"os"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
)

// processStart approximates the process start time (package init runs
// before main). It misses only the dynamic loader time.
var processStart = time.Now()

// startupProbeEnv enables the startup probe used to measure the cold-start
// and idle-RAM baselines (NFR). Its value is how long the app stays open
// after the main window runtime is ready, e.g. SONIAE_STARTUP_PROBE=5s.
const startupProbeEnv = "SONIAE_STARTUP_PROBE"

// installStartupProbe prints the time-to-ready of window and quits the app
// after the configured delay. It does nothing when the env var is unset.
func installStartupProbe(app *application.App, window *application.WebviewWindow) {
	raw := os.Getenv(startupProbeEnv)
	if raw == "" {
		return
	}
	linger, err := time.ParseDuration(raw)
	if err != nil {
		fmt.Fprintf(os.Stderr, "soniae-probe: invalid %s=%q: %v\n", startupProbeEnv, raw, err)
		return
	}
	window.OnWindowEvent(events.Common.WindowRuntimeReady, func(*application.WindowEvent) {
		fmt.Fprintf(os.Stderr, "soniae-probe ready_ms=%d pid=%d\n",
			time.Since(processStart).Milliseconds(), os.Getpid())
		time.AfterFunc(linger, app.Quit)
	})
}
