package services

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

func usageEvents(em *fakeEmitter) []UsageEvent {
	var out []UsageEvent
	for _, ev := range em.snapshot() {
		if ev.name != EventUsage {
			continue
		}
		out = append(out, ev.data.(UsageEvent))
	}
	return out
}

func TestUsageEventAndAggregates(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t, []string{"Testo scritto."}, []string{reviewAnswer(9, nil)}, nil)
	env := newScriptEnv(t, srv)

	id := env.runMode(t, domain.ModeWriterReview)
	env.em.waitTerminal(t, id)
	env.em.waitFor(t, "two usage events", func() bool { return len(usageEvents(env.em)) >= 2 })

	evs := usageEvents(env.em)
	roles := map[domain.Role]UsageEvent{}
	for _, e := range evs {
		roles[e.Role] = e
		if e.JobID != id || e.SceneID != env.scene.ID || e.ProviderID == "" || e.Model != "fake-model" ||
			e.TokensIn == 0 || e.TokensOut == 0 || e.At.IsZero() {
			t.Errorf("usage event = %+v", e)
		}
	}
	if _, ok := roles[domain.RoleWriter]; !ok {
		t.Errorf("no writer usage event: %+v", evs)
	}
	if _, ok := roles[domain.RoleReviewer]; !ok {
		t.Errorf("no reviewer usage event: %+v", evs)
	}

	sum, err := env.studio.UsageSummary(ctx, "")
	if err != nil || len(sum) != 2 {
		t.Fatalf("UsageSummary = %+v, %v", sum, err)
	}
	for _, s := range sum {
		if s.Calls != 1 || s.ProviderID == "" || s.TokensIn == 0 || s.LastAt.IsZero() {
			t.Errorf("totals = %+v", s)
		}
	}
	future := time.Now().Add(time.Hour).UTC().Format(time.RFC3339)
	if none, err := env.studio.UsageSummary(ctx, future); err != nil || len(none) != 0 {
		t.Errorf("future since = %+v, %v", none, err)
	}
	wantCode(t, func() error { _, err := env.studio.UsageSummary(ctx, "yesterday"); return err }(), CodeInvalidInput)

	recent, err := env.studio.RecentUsage(ctx, 10)
	if err != nil || len(recent) != 2 || recent[0].JobID != id || recent[0].ProviderID == "" {
		t.Errorf("RecentUsage = %+v, %v", recent, err)
	}
}

func TestUsageBindingsNeedAProject(t *testing.T) {
	project := NewProjectService(WithConfigDir(t.TempDir()))
	studio := NewStudioService(project, nil, nil)
	_, err := studio.UsageSummary(context.Background(), "")
	wantCode(t, err, CodeNoProjectOpen)
	_, err = studio.RecentUsage(context.Background(), 5)
	wantCode(t, err, CodeNoProjectOpen)
}

func TestCheckProviders(t *testing.T) {
	ctx := context.Background()
	f := newFixture(t)
	if got, err := f.svc.CheckProviders(ctx); err != nil || got == nil || len(got) != 0 {
		t.Fatalf("no providers = %#v, %v", got, err)
	}
	good := newFakeLLM(t)
	locked := newFakeLLM(t)
	locked.wantKey = "other-key"
	dead := httptest.NewServer(http.NotFoundHandler())
	deadURL := dead.URL + "/v1"
	dead.Close()

	p1 := f.addProvider(t, good.baseURL())
	p2 := f.addProvider(t, locked.baseURL())
	p3 := f.addProvider(t, deadURL)
	if err := f.svc.SetAPIKey(ctx, p2.ID, testSecret); err != nil {
		t.Fatal(err)
	}

	got, err := f.svc.CheckProviders(ctx)
	if err != nil || len(got) != 3 {
		t.Fatalf("statuses = %+v, %v", got, err)
	}
	if got[0].ProviderID != p1.ID || !got[0].OK || got[0].ModelCount != 2 || got[0].Error != "" || got[0].ErrorCode != "" || got[0].CheckedAt.IsZero() {
		t.Errorf("good = %+v", got[0])
	}
	if got[1].ProviderID != p2.ID || got[1].OK || got[1].ErrorCode != string(CodeAuth) || got[1].Error == "" {
		t.Errorf("locked = %+v", got[1])
	}
	if got[2].ProviderID != p3.ID || got[2].OK || got[2].ErrorCode != string(CodeProviderUnavailable) {
		t.Errorf("dead = %+v", got[2])
	}
	for _, st := range got {
		if strings.Contains(st.Error, testSecret) || strings.Contains(st.Error, "http") {
			t.Errorf("status leaks detail: %+v", st)
		}
	}
}

// A canceled context ends the checks at once, reported per provider.
func TestCheckProvidersCanceled(t *testing.T) {
	f := newFixture(t)
	f.addProvider(t, newFakeLLM(t).baseURL())
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	got, err := f.svc.CheckProviders(ctx)
	if err != nil || len(got) != 1 || got[0].OK || got[0].ErrorCode != string(CodeCanceled) {
		t.Errorf("canceled = %+v, %v", got, err)
	}
}

func critiqueFixture(t *testing.T, srv *scriptServer) (*fixture, domain.ProviderConfig) {
	t.Helper()
	f := newFixture(t)
	p := f.addProvider(t, srv.URL+"/v1")
	m := domain.DefaultRoleMatrix()
	m.Reviewer.ProviderID, m.Reviewer.Model, m.Reviewer.ReasoningEffort = p.ID, "judge-model", domain.ReasoningNone
	if _, err := f.svc.SetRoleMatrix(context.Background(), m); err != nil {
		t.Fatal(err)
	}
	return f, p
}

func TestTestCritique(t *testing.T) {
	ctx := context.Background()
	srv := newScriptServer(t, nil, []string{reviewAnswer(6, func(r *domain.ReviewReport) { r.Verdict = domain.VerdictPass })}, nil)
	f, p := critiqueFixture(t, srv)

	res, err := f.svc.TestCritique(ctx, CritiqueTestInput{Text: "  Il vento ululava. Lei tremava.  ", Beat: "Tensione"})
	if err != nil {
		t.Fatal(err)
	}
	// The verdict follows the score and the default threshold, not the model.
	if res.Report.Score != 6 || res.Report.Verdict != domain.VerdictNeedsRefine || res.RawJSON == "" || res.LatencyMs < 0 {
		t.Errorf("result = %+v", res)
	}
	if res.Usage.Role != domain.RoleReviewer || res.Usage.Model != "judge-model" || res.Usage.ProviderID != p.ID || res.Usage.TokensIn != 50 || res.Usage.TokensOut != 20 {
		t.Errorf("usage = %+v", res.Usage)
	}
	if srv.count("review") != 1 {
		t.Errorf("review calls = %d, want 1", srv.count("review"))
	}

	// Override of the model on the same provider.
	if _, err := f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", Model: "other"}); err != nil {
		t.Errorf("model override: %v", err)
	}
	// Another provider needs a model; with one it works without a role profile.
	_, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", ProviderID: "elsewhere"})
	wantCode(t, err, CodeInvalidInput)
	_, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", ProviderID: "elsewhere", Model: "m"})
	wantCode(t, err, CodeNotFound)
	_, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", Role: "poet"})
	wantCode(t, err, CodeInvalidInput)
	_, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "  \n "})
	wantCode(t, err, CodeInvalidInput)
	// The writer role is not configured in this fixture.
	_, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", Role: domain.RoleWriter})
	wantCode(t, err, CodeRoleNotConfigured)
	res, err = f.svc.TestCritique(ctx, CritiqueTestInput{Text: "x", Role: domain.RoleWriter, ProviderID: p.ID, Model: "w"})
	if err != nil || res.Usage.Role != domain.RoleWriter || res.Usage.Model != "w" {
		t.Errorf("writer override = %+v, %v", res, err)
	}
}

func TestTestCritiqueInvalidReport(t *testing.T) {
	srv := newScriptServer(t, nil, []string{reviewAnswer(5, func(r *domain.ReviewReport) { r.Score = 99 })}, nil)
	f, _ := critiqueFixture(t, srv)
	_, err := f.svc.TestCritique(context.Background(), CritiqueTestInput{Text: "testo"})
	wantCode(t, err, CodeReviewInvalidJSON)
}

func TestTestCritiqueOverflow(t *testing.T) {
	srv := newScriptServer(t, nil, []string{reviewAnswer(5, nil)}, nil)
	f, _ := critiqueFixture(t, srv)
	_, err := f.svc.TestCritique(context.Background(), CritiqueTestInput{Text: strings.Repeat("parola ", 40000)})
	wantCode(t, err, CodeContextOverflow)
	if srv.count("review") != 0 {
		t.Error("an overflowing prompt must not reach the provider")
	}
}
