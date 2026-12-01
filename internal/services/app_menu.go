package services

import "log/slog"

// menuOpenMatrix is the menu action handled by Go: it never reaches the
// frontend.
const menuOpenMatrix = "open_model_matrix"

// menuEntry is a custom menu item. The labels are shown to the user, so they
// are Italian; the accelerators use the Wails syntax.
type menuEntry struct {
	Label  string
	Accel  string
	Action string
}

var (
	fileMenuEntries = []menuEntry{
		{"Nuovo progetto…", "CmdOrCtrl+N", MenuNewProject},
		{"Apri progetto…", "CmdOrCtrl+O", MenuOpenProject},
		{"Chiudi progetto", "", MenuCloseProject},
		{"Salva versione", "CmdOrCtrl+S", MenuSaveVersion},
	}
	// Accelerators avoid the macOS system ones (Cmd+Shift+3/4/5 screenshots)
	// and the Milkdown commonmark keymap (Mod-Alt-0..6, Mod-Shift-7/8/9,
	// Mod-Shift-B): Shift+1/Shift+2 and Cmd+/ are free.
	viewMenuEntries = []menuEntry{
		{"Cerca nel libro…", "CmdOrCtrl+Shift+F", MenuSearch},
		{"Mostra o nascondi Navigator", "CmdOrCtrl+Shift+1", MenuToggleNavigator},
		{"Mostra o nascondi Inspector", "CmdOrCtrl+Shift+2", MenuToggleInspector},
		{"Modalità Focus", "CmdOrCtrl+Shift+Enter", MenuToggleFocus},
	}
	helpMenuEntries = []menuEntry{
		{"Scorciatoie da tastiera", "CmdOrCtrl+/", MenuShortcuts},
	}
	windowMenuEntries = []menuEntry{
		{"Model Matrix", "CmdOrCtrl+Shift+M", menuOpenMatrix},
	}
)

func logMenuError(action string, err error) {
	slog.Warn("menu action failed", "action", action, "err", err)
}
