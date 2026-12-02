package services

import (
	"log/slog"
	"runtime"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"github.com/efremropelato/soniae/internal/appconfig"
)

// Window names and geometry (TR-05).
const (
	MainWindowName   = "main"
	matrixWindowName = "matrix"
	matrixWindowURL  = "/#/matrix"
)

// WindowBackground returns the window background for the system theme: the
// parchment of the light theme or the navy of the dark one (frontend/src/app/theme.ts). It avoids a light flash
// at startup in dark mode; the page paints its own background right after.
func WindowBackground(dark bool) application.RGBA {
	if dark {
		return application.NewRGB(17, 28, 51) // #111C33
	}
	return application.NewRGB(250, 249, 246) // #FAF9F6
}

// ResolveDark reports whether the window should start dark: the theme chosen
// in the UI preferences, or the system one for "system" (and any unknown
// value).
func ResolveDark(theme string, systemDark bool) bool {
	switch theme {
	case appconfig.ThemeDark:
		return true
	case appconfig.ThemeLight:
		return false
	default:
		return systemDark
	}
}

// Attach connects the shell to the Wails application: it installs the
// native menu. Call it right after application.New.
func (s *Shell) Attach(app *application.App) {
	s.setHost(wailsHost{app: app})
	app.Menu.SetApplicationMenu(s.buildMenu(app))
}

// HookMainWindow vetoes the first attempt to close the main window and
// starts the close handshake (see closeGate).
//
// Wails 3.1.0 routes the native close (red button, Alt+F4) to the
// WindowClosing event; a hook that cancels the event keeps the window open.
// Cmd+Q and the Quit item go through Options.ShouldQuit (the macOS
// applicationShouldTerminate, destroy on Windows and Linux), which is Shell.ShouldQuit.
func (s *Shell) HookMainWindow(w *application.WebviewWindow) {
	w.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !s.AllowClose() {
			e.Cancel()
		}
	})
}

type wailsHost struct{ app *application.App }

func (h wailsHost) Quit() { h.app.Quit() }

func (h wailsHost) FocusMain() {
	w, ok := h.app.Window.GetByName(MainWindowName)
	if !ok {
		return
	}
	raise(w)
}

func (h wailsHost) ShowModelMatrix() error {
	if w, ok := h.app.Window.GetByName(matrixWindowName); ok {
		raise(w)
		return nil
	}
	h.app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:             matrixWindowName,
		Title:            "Soniae — Model Matrix",
		Width:            1100,
		Height:           760,
		MinWidth:         800,
		MinHeight:        560,
		BackgroundColour: WindowBackground(h.app.Env.IsDarkMode()),
		URL:              matrixWindowURL,
	})
	return nil
}

func raise(w application.Window) {
	if w.IsMinimised() {
		w.UnMinimise()
	}
	w.Show()
	w.Focus()
}

// buildMenu builds the application menu (Italian labels).
func (s *Shell) buildMenu(app *application.App) *application.Menu {
	menu := app.NewMenu()

	if runtime.GOOS == "darwin" {
		appMenu := menu.AddSubmenu("Soniae")
		appMenu.AddRole(application.About)
		appMenu.AddSeparator()
		appMenu.AddRole(application.Hide)
		appMenu.AddRole(application.HideOthers)
		appMenu.AddRole(application.UnHide)
		appMenu.AddSeparator()
		appMenu.AddRole(application.Quit)
		relabel(appMenu, application.About, "Informazioni su Soniae")
		relabel(appMenu, application.Hide, "Nascondi Soniae")
		relabel(appMenu, application.HideOthers, "Nascondi altre")
		relabel(appMenu, application.UnHide, "Mostra tutto")
		relabel(appMenu, application.Quit, "Esci da Soniae")
	}

	file := menu.AddSubmenu("File")
	s.addEntries(file, fileMenuEntries)
	if runtime.GOOS != "darwin" {
		file.AddSeparator()
		file.AddRole(application.Quit)
		relabel(file, application.Quit, "Esci")
	}

	// Edit roles are needed by the editor inside the WebView.
	edit := menu.AddSubmenu("Modifica")
	for _, r := range []struct {
		role  application.Role
		label string
	}{
		{application.Undo, "Annulla"},
		{application.Redo, "Ripeti"},
		{application.NoRole, ""},
		{application.Cut, "Taglia"},
		{application.Copy, "Copia"},
		{application.Paste, "Incolla"},
		{application.SelectAll, "Seleziona tutto"},
	} {
		if r.role == application.NoRole {
			edit.AddSeparator()
			continue
		}
		edit.AddRole(r.role)
		relabel(edit, r.role, r.label)
	}

	view := menu.AddSubmenu("Vista")
	s.addEntries(view, viewMenuEntries)
	view.AddSeparator()
	view.AddRole(application.ToggleFullscreen)
	relabel(view, application.ToggleFullscreen, "Schermo intero")

	win := menu.AddSubmenu("Finestra")
	s.addEntries(win, windowMenuEntries)
	win.AddSeparator()
	win.AddRole(application.Minimise)
	relabel(win, application.Minimise, "Riduci a icona")

	help := menu.AddSubmenu("Aiuto")
	s.addEntries(help, helpMenuEntries)

	return menu
}

func relabel(m *application.Menu, role application.Role, label string) {
	if it := m.FindByRole(role); it != nil {
		it.SetLabel(label)
	} else {
		slog.Warn("menu role not found, label left as is", "role", int(role))
	}
}

func (s *Shell) addEntries(m *application.Menu, entries []menuEntry) {
	for _, e := range entries {
		item := m.Add(e.Label)
		if e.Accel != "" {
			item.SetAccelerator(e.Accel)
		}
		action := e.Action
		item.OnClick(func(*application.Context) { s.MenuAction(action) })
	}
}
