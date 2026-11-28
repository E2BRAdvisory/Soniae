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
	// Cmd/Ctrl+Shift+F is the search shortcut of the frontend.
	viewMenuEntries = []menuEntry{
		{"Modalità Focus", "CmdOrCtrl+Shift+Enter", MenuToggleFocus},
	}
	windowMenuEntries = []menuEntry{
		{"Model Matrix", "CmdOrCtrl+Shift+M", menuOpenMatrix},
	}
)

func logMenuError(action string, err error) {
	slog.Warn("menu action failed", "action", action, "err", err)
}
