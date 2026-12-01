package services

import (
	"sync"

	"github.com/wailsapp/wails/v3/pkg/application"
)

// projectExt is the extension of Soniae project files.
const projectExt = ".soniae"

// dialogs is the native file-dialog surface ProjectService needs. Both
// methods return "" when the user cancels. The Wails implementation cannot
// run in unit tests, so tests inject a fake.
type dialogs interface {
	ChooseOpenPath() (string, error)
	ChooseSavePath(suggestedFilename string) (string, error)
	// ChooseExportPath shows a save dialog with a single filter on the
	// extension ext (with the dot) described by label.
	ChooseExportPath(suggestedFilename, ext, label string) (string, error)
}

// LazyDialogs is a dialogs implementation whose target is set after
// construction, because the Wails app that owns the dialogs exists only
// after application.New, which in turn needs the services.
type LazyDialogs struct {
	mu sync.RWMutex
	d  dialogs
}

// NewLazyDialogs returns LazyDialogs with no target yet; until Set is
// called the dialogs behave as if the user canceled.
func NewLazyDialogs() *LazyDialogs { return &LazyDialogs{} }

// Set points the dialogs at the Wails application.
func (l *LazyDialogs) Set(app *application.App) {
	l.mu.Lock()
	l.d = wailsDialogs{app: app}
	l.mu.Unlock()
}

func (l *LazyDialogs) target() dialogs {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.d
}

// ChooseOpenPath implements dialogs.
func (l *LazyDialogs) ChooseOpenPath() (string, error) {
	if d := l.target(); d != nil {
		return d.ChooseOpenPath()
	}
	return "", nil
}

// ChooseSavePath implements dialogs.
func (l *LazyDialogs) ChooseSavePath(name string) (string, error) {
	if d := l.target(); d != nil {
		return d.ChooseSavePath(name)
	}
	return "", nil
}

// ChooseExportPath implements dialogs.
func (l *LazyDialogs) ChooseExportPath(name, ext, label string) (string, error) {
	if d := l.target(); d != nil {
		return d.ChooseExportPath(name, ext, label)
	}
	return "", nil
}

type wailsDialogs struct{ app *application.App }

func (w wailsDialogs) ChooseOpenPath() (string, error) {
	d := w.app.Dialog.OpenFile().
		SetTitle("Apri progetto").
		CanChooseFiles(true).
		CanChooseDirectories(false).
		AddFilter("Progetto Soniae", "*"+projectExt)
	if win := w.app.Window.Current(); win != nil {
		d.AttachToWindow(win)
	}
	return d.PromptForSingleSelection()
}

func (w wailsDialogs) ChooseExportPath(name, ext, label string) (string, error) {
	d := w.app.Dialog.SaveFile().
		SetMessage("Esporta manoscritto").
		CanCreateDirectories(true).
		SetFilename(name).
		AddFilter(label, "*"+ext)
	if win := w.app.Window.Current(); win != nil {
		d.AttachToWindow(win)
	}
	return d.PromptForSingleSelection()
}

func (w wailsDialogs) ChooseSavePath(name string) (string, error) {
	d := w.app.Dialog.SaveFile().
		SetMessage("Nuovo progetto").
		CanCreateDirectories(true).
		SetFilename(name).
		AddFilter("Progetto Soniae", "*"+projectExt)
	if win := w.app.Window.Current(); win != nil {
		d.AttachToWindow(win)
	}
	return d.PromptForSingleSelection()
}
