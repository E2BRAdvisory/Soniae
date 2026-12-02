// Command soniae is the desktop entry point of Soniae, a local-first
// editorial studio that orchestrates several LLMs (Writer, Reviewer,
// Summarizer) to write long-form fiction.
package main

import (
	"embed"
	"errors"
	"log"
	"runtime"
	"sync/atomic"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/keyring"
	"github.com/efremropelato/soniae/internal/services"
)

// assets holds the production frontend build, embedded into the binary.
//
//go:embed all:frontend/dist
var assets embed.FS

// appIcon is the application icon (docs/brand/render.sh renders it from
// docs/brand/soniae-appicon.svg), for the About panel and the window icon on
// Windows and Linux. See runtimeIcon for macOS.
//
//go:embed build/appicon.png
var appIcon []byte

// runtimeIcon is the icon passed to Wails. On macOS it is nil: Wails would
// set it as the Dock icon at runtime, replacing the Icon Composer icon of
// Assets.car (which follows the light, dark and tinted appearances) with a
// static PNG; the About panel takes the bundle icon anyway.
func runtimeIcon() []byte {
	if runtime.GOOS == "darwin" {
		return nil
	}
	return appIcon
}

// appID identifies the application for the single-instance lock and the
// bundle identifier (see build/config.yml).
const appID = "com.efremropelato.soniae"

func main() {
	// Created once the app runs (see ApplicationStarted below); read by the
	// second-instance callback from another goroutine.
	var mainWindow atomic.Pointer[application.WebviewWindow]

	// Shared, created once: the config store (config.json), the OS keyring
	// and the LLM registry that resolves roles into drivers, which
	// StudioService uses to run the pipeline.
	cfgDir, err := appconfig.DefaultDir()
	if err != nil {
		log.Fatal(err)
	}
	cfgStore, cfgErr := appconfig.NewConfigStore(cfgDir)
	if cfgErr != nil && !errors.Is(cfgErr, appconfig.ErrConfigReset) {
		log.Fatal(cfgErr)
	}
	secrets := keyring.NewOS()
	registry := services.NewRegistry(cfgStore, secrets)

	// The Wails app that emits events exists only after application.New, so
	// the studio service gets a lazy emitter that is pointed at the app
	// right after.
	emitter := services.NewLazyEmitter()
	// Same cycle for the native file dialogs of the project service.
	dialogs := services.NewLazyDialogs()
	project := services.NewProjectService(services.WithDialogs(dialogs), services.WithEmitter(emitter))
	studio := services.NewStudioService(project, registry, emitter)
	// Window-level behavior: quit handshake, native menu, Model Matrix window.
	shell := services.NewShell(project, emitter)

	app := application.New(application.Options{
		Name: "Soniae",
		// Shown in the About panel under the name: the payoff of the brand, then what the app is.
		Description: "Stories, thoughtfully crafted.\nStudio editoriale local-first per opere narrative con LLM",
		Icon:        runtimeIcon(),
		Services: []application.Service{
			application.NewService(services.NewPingService()),
			application.NewService(project),
			application.NewService(services.NewProviderService(cfgStore, secrets, registry,
				services.WithConfigError(cfgErr), services.WithProviderEmitter(emitter))),
			application.NewService(studio),
			application.NewService(services.NewAppService(shell, services.WithUIPrefsStore(cfgStore))),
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
				if w := mainWindow.Load(); w != nil {
					w.Restore()
					w.Focus()
				}
			},
		},
		// Cmd+Q, the Quit item and app.Quit: vetoed until the frontend has
		// flushed and the project is closed (see services.Shell).
		ShouldQuit: shell.ShouldQuit,
		Mac: application.MacOptions{
			ApplicationShouldTerminateAfterLastWindowClosed: true,
		},
	})

	emitter.Set(services.NewWailsEmitter(app))
	dialogs.Set(app)

	// Env.IsDarkMode needs the platform app, which exists only once Run has
	// started, so before it the colour is the light one (unless the theme
	// preference is explicit). ApplicationStarted
	// then corrects it for a dark system, and the inline style of
	// frontend/index.html covers the page itself.
	theme := cfgStore.UIPrefs().Theme // an explicit light or dark theme wins over the system one
	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             services.MainWindowName,
		Title:            "Soniae",
		Width:            1280,
		Height:           800,
		MinWidth:         960,
		MinHeight:        600,
		BackgroundColour: services.WindowBackground(services.ResolveDark(theme, app.Env.IsDarkMode())),
		URL:              "/",
	})
	mainWindow.Store(win)
	shell.Attach(app)
	shell.HookMainWindow(win)
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		if services.ResolveDark(theme, app.Env.IsDarkMode()) {
			win.SetBackgroundColour(services.WindowBackground(true))
		}
	})

	installStartupProbe(app, win)

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
