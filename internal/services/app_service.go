package services

import (
	"errors"
	"sync"

	"github.com/efremropelato/soniae/internal/appconfig"
)

// windowHost is the native side the app shell drives. The Wails
// implementation lives in app_wails.go; tests use a fake.
type windowHost interface {
	// ShowModelMatrix creates the Model Matrix window or raises it.
	ShowModelMatrix() error
	// FocusMain raises the main window.
	FocusMain()
	// Quit terminates the application.
	Quit()
}

// Shell holds the app-level behavior around the windows: the close
// handshake, the native menu and the Model Matrix window. It is not a Wails
// service (its exported methods are not bindings): the frontend reaches it
// through AppService.
type Shell struct {
	em   Emitter
	gate *closeGate

	mu   sync.RWMutex
	host windowHost
}

// NewShell returns a Shell. project is closed by the quit handshake; em
// receives soniae:app:flush and soniae:menu. The native host is attached
// later (see Attach in app_wails.go), because the Wails app needs the
// services first.
func NewShell(project *ProjectService, em Emitter) *Shell {
	s := &Shell{em: em}
	s.gate = newCloseGate(em, project, func() {
		if h := s.target(); h != nil {
			h.Quit()
		}
	})
	return s
}

func (s *Shell) setHost(h windowHost) {
	s.mu.Lock()
	s.host = h
	s.mu.Unlock()
}

func (s *Shell) target() windowHost {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.host
}

// ShouldQuit is the application option of the same name: it runs on Cmd+Q,
// the Quit menu item and app.Quit. It vetoes the first attempt and quits for
// real when the handshake is done.
func (s *Shell) ShouldQuit() bool { return s.gate.Request() }

// AllowClose is the main window WindowClosing hook: it reports whether the
// window may close now (false means: cancel the event).
func (s *Shell) AllowClose() bool { return s.gate.Request() }

// OpenModelMatrix opens the Model Matrix window or brings it to the front.
func (s *Shell) OpenModelMatrix() error {
	h := s.target()
	if h == nil {
		return errors.New("window host not attached")
	}
	return h.ShowModelMatrix()
}

// MenuAction runs a menu action: open_model_matrix is handled here, the
// others are forwarded to the main window as soniae:menu.
func (s *Shell) MenuAction(action string) {
	if action == menuOpenMatrix {
		if err := s.OpenModelMatrix(); err != nil {
			logMenuError(action, err)
		}
		return
	}
	if h := s.target(); h != nil {
		h.FocusMain()
	}
	s.em.Emit(EventMenu, MenuEvent{Action: action})
}

// AppService exposes the window-level operations to the frontend.
type AppService struct {
	shell *Shell
	cfg   *appconfig.ConfigStore
}

// AppOption customizes an AppService at construction (public methods become
// bindings, so dependencies are not set through setters).
type AppOption func(*AppService)

// WithUIPrefsStore sets the config store that holds the UI preferences.
func WithUIPrefsStore(cfg *appconfig.ConfigStore) AppOption {
	return func(a *AppService) { a.cfg = cfg }
}

// NewAppService returns the service bound to shell.
func NewAppService(shell *Shell, opts ...AppOption) *AppService {
	a := &AppService{shell: shell}
	for _, o := range opts {
		o(a)
	}
	return a
}

// GetUIPrefs returns the UI preferences (theme, editor font size and width,
// typewriter mode); the defaults when none were saved.
func (a *AppService) GetUIPrefs() appconfig.UIPrefs {
	if a.cfg == nil {
		return appconfig.DefaultUIPrefs()
	}
	return a.cfg.UIPrefs()
}

// SetUIPrefs validates and saves the UI preferences (theme system, light or
// dark; font size 14-24; width 600-1000, otherwise invalid_input) and tells
// every window with soniae:ui:prefs.
func (a *AppService) SetUIPrefs(p appconfig.UIPrefs) error {
	if a.cfg == nil {
		return toAppError(errors.New("ui preferences store not available"))
	}
	if err := a.cfg.SetUIPrefs(p); err != nil {
		return toAppError(err)
	}
	if a.shell.em != nil {
		a.shell.em.Emit(EventUIPrefsChanged, UIPrefsChangedEvent{Prefs: p})
	}
	return nil
}

// OpenModelMatrix opens the Model Matrix window (a second native window at
// /#/matrix) or brings it to the front when it already exists. Closing it
// destroys it; the next call creates it again.
func (a *AppService) OpenModelMatrix() error {
	return toAppError(a.shell.OpenModelMatrix())
}

// FlushDone answers a soniae:app:flush. token is the one carried by the
// event; unknown or late tokens are ignored. saved=true means the pending
// state is safe and the app can quit; saved=false cancels the quit: the
// window stays open and the frontend asks the author whether to stay or call
// QuitWithoutSaving.
func (a *AppService) FlushDone(token string, saved bool) {
	a.shell.gate.Confirm(token, saved)
}

// QuitWithoutSaving quits the app without a new flush: the explicit choice of
// the author after a failed save. The project is still closed (checkpoint,
// running jobs canceled).
func (a *AppService) QuitWithoutSaving() {
	a.shell.gate.QuitWithoutSaving()
}
