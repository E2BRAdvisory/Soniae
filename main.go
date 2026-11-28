// Command soniae is the desktop entry point of Soniae, a local-first
// editorial studio that orchestrates several LLMs (Writer, Reviewer,
// Summarizer) to write long-form fiction.
package main

import (
	"embed"
	"log"

	"github.com/wailsapp/wails/v3/pkg/application"

	"github.com/efremropelato/soniae/internal/services"
)

// assets holds the production frontend build, embedded into the binary.
//
//go:embed all:frontend/dist
var assets embed.FS

// appID identifies the application for the single-instance lock and the
// bundle identifier (see build/config.yml).
const appID = "com.efremropelato.soniae"

func main() {
	var mainWindow *application.WebviewWindow

	// The Wails app that emits events exists only after application.New, so
	// the studio service gets a lazy emitter that is pointed at the app
	// right after.
	emitter := services.NewLazyEmitter()
	studio := services.NewStudioService(emitter)
	// Same cycle for the native file dialogs of the project service.
	dialogs := services.NewLazyDialogs()
	project := services.NewProjectService(services.WithDialogs(dialogs))

	app := application.New(application.Options{
		Name:        "Soniae",
		Description: "Studio editoriale local-first per opere narrative con LLM",
		Services: []application.Service{
			application.NewService(services.NewPingService()),
			application.NewService(project),
			application.NewService(services.NewProviderService()),
			application.NewService(studio),
		},
		Assets: application.AssetOptions{
			Handler: application.AssetFileServerFS(assets),
		},
		// One process owns one open project file: the SQLite database runs
		// with locking_mode=EXCLUSIVE (ADR 0002), so a second instance is
		// redirected to the first one.
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: appID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				if mainWindow != nil {
					mainWindow.Restore()
					mainWindow.Focus()
				}
			},
		},
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	emitter.Set(services.NewWailsEmitter(app))
	dialogs.Set(app)

	mainWindow = app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             "main",
		Title:            "Soniae",
		Width:            1280,
		Height:           800,
		MinWidth:         960,
		MinHeight:        600,
		BackgroundColour: application.NewRGB(250, 248, 244),
		URL:              "/",
	})

	installStartupProbe(app, mainWindow)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
