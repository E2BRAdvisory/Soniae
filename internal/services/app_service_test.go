package services

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"github.com/efremropelato/soniae/internal/appconfig"
	"github.com/efremropelato/soniae/internal/domain"
	"github.com/efremropelato/soniae/internal/keyring"
)

type fakeHost struct {
	mu                  sync.Mutex
	matrix, focus, quit int
	matrixErr           error
}

func (h *fakeHost) ShowModelMatrix() error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.matrix++
	return h.matrixErr
}
func (h *fakeHost) FocusMain() { h.mu.Lock(); h.focus++; h.mu.Unlock() }
func (h *fakeHost) Quit()      { h.mu.Lock(); h.quit++; h.mu.Unlock() }

func TestShellMenuActions(t *testing.T) {
	em := &fakeEmitter{}
	host := &fakeHost{}
	sh := NewShell(NewProjectService(WithConfigDir(t.TempDir())), em)
	sh.setHost(host)

	// Frontend actions are forwarded after raising the main window.
	for _, a := range []string{
		MenuNewProject, MenuOpenProject, MenuCloseProject, MenuSaveVersion, MenuToggleFocus,
		MenuSearch, MenuToggleNavigator, MenuToggleInspector, MenuShortcuts,
	} {
		sh.MenuAction(a)
	}
	evs := em.snapshot()
	if len(evs) != 9 || host.focus != 9 || host.matrix != 0 {
		t.Fatalf("events = %v, focus = %d, matrix = %d", evs, host.focus, host.matrix)
	}
	if evs[0].name != EventMenu || evs[0].data.(MenuEvent).Action != "new_project" || evs[4].data.(MenuEvent).Action != "toggle_focus" ||
		evs[5].data.(MenuEvent).Action != "search" || evs[8].data.(MenuEvent).Action != "shortcuts" {
		t.Errorf("events = %v", evs)
	}

	// The Model Matrix entry is handled by Go and emits nothing.
	sh.MenuAction(menuOpenMatrix)
	if host.matrix != 1 || len(em.snapshot()) != 9 {
		t.Errorf("matrix = %d, events = %d", host.matrix, len(em.snapshot()))
	}
}

func TestResolveDark(t *testing.T) {
	cases := []struct {
		theme  string
		system bool
		want   bool
	}{
		{"system", true, true}, {"system", false, false}, {"dark", false, true}, {"light", true, false}, {"", true, true},
	}
	for _, c := range cases {
		if got := ResolveDark(c.theme, c.system); got != c.want {
			t.Errorf("ResolveDark(%q, %v) = %v", c.theme, c.system, got)
		}
	}
}

func TestAppServiceUIPrefs(t *testing.T) {
	em := &fakeEmitter{}
	sh := NewShell(NewProjectService(WithConfigDir(t.TempDir())), em)
	dir := t.TempDir()
	cfg, err := appconfig.NewConfigStore(dir)
	if err != nil {
		t.Fatal(err)
	}
	a := NewAppService(sh, WithUIPrefsStore(cfg))
	if got := a.GetUIPrefs(); got != appconfig.DefaultUIPrefs() {
		t.Fatalf("defaults expected: %+v", got)
	}
	err = a.SetUIPrefs(appconfig.UIPrefs{Theme: "neon", EditorFontSize: 17, EditorWidth: 760})
	wantCode(t, err, CodeInvalidInput)
	if len(em.snapshot()) != 0 {
		t.Fatal("a rejected change must not emit")
	}
	want := appconfig.UIPrefs{Theme: appconfig.ThemeDark, EditorFontSize: 20, EditorWidth: 900, Typewriter: true}
	if err := a.SetUIPrefs(want); err != nil {
		t.Fatal(err)
	}
	evs := em.snapshot()
	if len(evs) != 1 || evs[0].name != EventUIPrefsChanged || evs[0].data.(UIPrefsChangedEvent).Prefs != want {
		t.Fatalf("events = %v", evs)
	}
	if got := a.GetUIPrefs(); got != want {
		t.Errorf("GetUIPrefs = %+v", got)
	}
	// Without a store the service still answers with the defaults.
	if got := NewAppService(sh).GetUIPrefs(); got != appconfig.DefaultUIPrefs() {
		t.Errorf("no store: %+v", got)
	}
}

func TestAppServiceOpenModelMatrix(t *testing.T) {
	host := &fakeHost{}
	sh := NewShell(NewProjectService(WithConfigDir(t.TempDir())), &fakeEmitter{})
	svc := NewAppService(sh)

	// Not attached yet: an error, not a panic.
	if err := svc.OpenModelMatrix(); err == nil {
		t.Error("expected an error without a host")
	}
	sh.setHost(host)
	if err := svc.OpenModelMatrix(); err != nil || host.matrix != 1 {
		t.Errorf("OpenModelMatrix = %v, calls = %d", err, host.matrix)
	}
	host.matrixErr = errors.New("boom")
	if err := svc.OpenModelMatrix(); err == nil {
		t.Error("the host error must be reported")
	}
}

func TestShellShouldQuitAndFlushDone(t *testing.T) {
	em := &fakeEmitter{}
	host := &fakeHost{}
	project, _ := newTestProject(t)
	if _, err := project.CreateProject(context.Background(), filepath.Join(t.TempDir(), "q.soniae"), "Q"); err != nil {
		t.Fatal(err)
	}
	sh := NewShell(project, em)
	sh.setHost(host)
	svc := NewAppService(sh)

	if sh.ShouldQuit() {
		t.Fatal("the first quit attempt must be vetoed")
	}
	var token string
	em.waitFor(t, "soniae:app:flush", func() bool {
		for _, e := range em.snapshot() {
			if e.name == EventAppFlush {
				token = e.data.(AppFlushEvent).Token
				return true
			}
		}
		return false
	})
	svc.FlushDone(token, true)
	em.waitFor(t, "quit", func() bool { host.mu.Lock(); defer host.mu.Unlock(); return host.quit == 1 })
	if project.isOpen() {
		t.Error("the project must be closed before quitting")
	}
	if !sh.ShouldQuit() || !sh.AllowClose() {
		t.Error("after the handshake quit and close are allowed")
	}
}

func TestMenuSpec(t *testing.T) {
	valid := map[string]bool{
		MenuNewProject: true, MenuOpenProject: true, MenuCloseProject: true,
		MenuSaveVersion: true, MenuToggleFocus: true, menuOpenMatrix: true,
		MenuSearch: true, MenuToggleNavigator: true, MenuToggleInspector: true, MenuShortcuts: true,
	}
	accels := map[string]string{}
	seen := map[string]bool{}
	for _, list := range [][]menuEntry{fileMenuEntries, viewMenuEntries, windowMenuEntries, helpMenuEntries} {
		for _, e := range list {
			if strings.TrimSpace(e.Label) == "" || !valid[e.Action] {
				t.Errorf("bad entry %+v", e)
			}
			seen[e.Action] = true
			if e.Accel != "" {
				if prev, dup := accels[e.Accel]; dup {
					t.Errorf("accelerator %s used by %s and %s", e.Accel, prev, e.Action)
				}
				accels[e.Accel] = e.Action
			}
		}
	}
	for a := range valid {
		if !seen[a] {
			t.Errorf("action %s has no menu entry", a)
		}
	}
	if accels["CmdOrCtrl+Shift+F"] != MenuSearch {
		t.Error("CmdOrCtrl+Shift+F must open the book search")
	}
}

func TestWindowBackground(t *testing.T) {
	l, d := WindowBackground(false), WindowBackground(true)
	if l == d || d.Red != 17 || d.Blue != 51 || l.Red != 250 || l.Blue != 246 {
		t.Errorf("light = %+v, dark = %+v", l, d)
	}
}

func TestProjectChangedEvents(t *testing.T) {
	ctx := context.Background()
	em := &fakeEmitter{}
	p := NewProjectService(WithConfigDir(t.TempDir()), WithEmitter(em))
	t.Cleanup(func() { _ = p.closeProject() })
	dir := t.TempDir()
	path := filepath.Join(dir, "a.soniae")

	last := func() ProjectChangedEvent {
		t.Helper()
		evs := em.snapshot()
		if len(evs) == 0 || evs[len(evs)-1].name != EventProjectChanged {
			t.Fatalf("events = %v", evs)
		}
		return evs[len(evs)-1].data.(ProjectChangedEvent)
	}

	if _, err := p.CreateProject(ctx, path, "Titolo"); err != nil {
		t.Fatal(err)
	}
	if ev := last(); !ev.Open || ev.Title != "Titolo" || filepath.Base(ev.Path) != "a.soniae" {
		t.Errorf("create: %+v", ev)
	}

	meta, _ := p.GetProjectMeta(ctx)
	meta.Title = "Nuovo"
	if _, err := p.UpdateProjectMeta(ctx, meta); err != nil {
		t.Fatal(err)
	}
	if ev := last(); !ev.Open || ev.Title != "Nuovo" || ev.Path == "" {
		t.Errorf("update: %+v", ev)
	}

	if err := p.CloseProject(ctx); err != nil {
		t.Fatal(err)
	}
	if ev := last(); ev.Open || ev.Path != "" || ev.Title != "" {
		t.Errorf("close: %+v", ev)
	}
	n := len(em.snapshot())
	_ = p.CloseProject(ctx) // idempotent and silent
	if len(em.snapshot()) != n {
		t.Error("closing a closed project must not emit")
	}

	if _, err := p.OpenProject(ctx, path); err != nil {
		t.Fatal(err)
	}
	if ev := last(); !ev.Open || ev.Title != "Nuovo" {
		t.Errorf("open: %+v", ev)
	}

	// Failures emit nothing.
	n = len(em.snapshot())
	if _, err := p.OpenProject(ctx, filepath.Join(dir, "missing.soniae")); err == nil {
		t.Fatal("expected an error")
	}
	if len(em.snapshot()) != n {
		t.Errorf("a failed call emitted: %v", em.snapshot()[n:])
	}
}

func TestConfigChangedEvents(t *testing.T) {
	ctx := context.Background()
	em := &fakeEmitter{}
	cfg, err := appconfig.NewConfigStore(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	secrets := keyring.NewMemory()
	s := NewProviderService(cfg, secrets, NewRegistry(cfg, secrets), WithProviderEmitter(em))
	count := func() int {
		c := 0
		for _, e := range em.snapshot() {
			if e.name == EventConfigChanged {
				c++
			}
		}
		return c
	}

	// A rejected change emits nothing.
	if _, err := s.SaveProvider(ctx, domain.ProviderConfig{Name: "", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://x"}); err == nil {
		t.Fatal("expected an error")
	}
	if count() != 0 {
		t.Fatal("a failed SaveProvider emitted")
	}

	p, err := s.SaveProvider(ctx, domain.ProviderConfig{Name: "P", Kind: domain.ProviderOpenAICompatible, BaseURL: "http://127.0.0.1:1/v1"})
	if err != nil || count() != 1 {
		t.Fatalf("SaveProvider: %v, events = %d", err, count())
	}
	if err := s.SetAPIKey(ctx, p.ID, "sk-secret"); err != nil || count() != 2 {
		t.Fatalf("SetAPIKey: %v, events = %d", err, count())
	}
	if err := s.SetAPIKey(ctx, "nope", "k"); err == nil || count() != 2 {
		t.Fatalf("SetAPIKey on unknown provider: %v, events = %d", err, count())
	}
	m := domain.DefaultRoleMatrix()
	m.Writer.ProviderID, m.Writer.Model = p.ID, "m"
	if _, err := s.SetRoleMatrix(ctx, m); err != nil || count() != 3 {
		t.Fatalf("SetRoleMatrix: %v, events = %d", err, count())
	}
	m.Writer.ProviderID = "ghost"
	if _, err := s.SetRoleMatrix(ctx, m); err == nil || count() != 3 {
		t.Fatalf("invalid SetRoleMatrix: %v, events = %d", err, count())
	}
	if err := s.DeleteProvider(ctx, p.ID); err != nil || count() != 4 {
		t.Fatalf("DeleteProvider: %v, events = %d", err, count())
	}
	if err := s.DeleteProvider(ctx, p.ID); err == nil || count() != 4 {
		t.Fatalf("second DeleteProvider: %v, events = %d", err, count())
	}
	for _, e := range em.snapshot() {
		if strings.Contains(strings.ToLower(fmt.Sprintf("%+v", e.data)), "sk-secret") {
			t.Error("event payload leaks the API key")
		}
	}
}
