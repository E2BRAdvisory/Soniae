package store

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func sampleReport(score float64) domain.ReviewReport {
	return domain.ReviewReport{
		Score: score, Verdict: domain.VerdictNeedsRefine, ExecutiveSummary: "Giudizio.",
		SubScores:        domain.SubScores{Pacing: 5, Dialogue: 6, Consistency: 7, ShowDontTell: 8},
		ContinuityAlerts: []domain.ContinuityAlert{{Severity: domain.SeverityHigh, BibleEntryID: "b1", QuoteExcerpt: "q", ConflictReason: "r"}},
		StyleCritiques:   []domain.StyleCritique{{Category: domain.CritiquePacing, QuoteExcerpt: "q", Suggestion: "s"}},

		RewriteInstructions: []string{"Fai questo."},
	}
}

func aiRevision(t *testing.T, s *Store, sceneID string) domain.Revision {
	t.Helper()
	rev, err := s.CreateRevision(context.Background(), sceneID, domain.AuthorWriterAI, "m", "Testo AI.", false)
	if err != nil {
		t.Fatal(err)
	}
	return rev
}

func TestSaveAndListReviews(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	_, _, other := mustScene(t, s, "Altra")
	r1 := aiRevision(t, s, sc.ID)
	r2 := aiRevision(t, s, sc.ID)
	ro := aiRevision(t, s, other.ID)

	first, err := s.SaveReview(ctx, r1.ID, "job1", sampleReport(4))
	if err != nil || first.ID == "" || first.Score != 4 || first.CreatedAt.IsZero() {
		t.Fatalf("%+v %v", first, err)
	}
	if _, err := s.SaveReview(ctx, r2.ID, "job1", sampleReport(9)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveReview(ctx, ro.ID, "job2", sampleReport(1)); err != nil {
		t.Fatal(err)
	}
	got, err := s.ListRevisionReviews(ctx, sc.ID)
	if err != nil || len(got) != 2 {
		t.Fatalf("%+v %v", got, err)
	}
	if got[0].RevisionID != r2.ID || got[1].RevisionID != r1.ID {
		t.Fatalf("newest first expected: %+v", got)
	}
	if got[1].Report.ContinuityAlerts[0].BibleEntryID != "b1" || got[1].Report.SubScores.Consistency != 7 || got[1].JobID != "job1" {
		t.Fatalf("report did not round-trip: %+v", got[1])
	}
	// Reviews never touch the revision: immutable, still not active.
	rev, _ := s.GetRevision(ctx, r1.ID)
	if rev.ContentMD != "Testo AI." {
		t.Fatalf("revision changed: %+v", rev)
	}
	node, _ := s.GetNode(ctx, sc.ID)
	if node.ActiveRevisionID != nil {
		t.Fatal("a review must not activate a revision")
	}
}

func TestListRevisionReviewsEmptyAndUnknownScene(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	got, err := s.ListRevisionReviews(ctx, sc.ID)
	if err != nil || got == nil || len(got) != 0 {
		t.Fatalf("%v %v", got, err)
	}
	if _, err := s.ListRevisionReviews(ctx, "nope"); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("got %v", err)
	}
}

func TestSaveReviewRejectsBadInput(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	rev := aiRevision(t, s, sc.ID)
	if _, err := s.SaveReview(ctx, "missing", "j", sampleReport(5)); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("unknown revision: %v", err)
	}
	bad := sampleReport(5)
	bad.Score = 42
	if _, err := s.SaveReview(ctx, rev.ID, "j", bad); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("bad score: %v", err)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM revision_reviews"); n != 0 {
		t.Fatalf("%d rows", n)
	}
	// nil lists are stored as arrays.
	nilLists := sampleReport(5)
	nilLists.ContinuityAlerts, nilLists.StyleCritiques, nilLists.RewriteInstructions = nil, nil, nil
	if _, err := s.SaveReview(ctx, rev.ID, "j", nilLists); err != nil {
		t.Fatal(err)
	}
	var raw string
	if err := s.db.QueryRow("SELECT report_json FROM revision_reviews").Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if want := `"continuity_alerts":[]`; !strings.Contains(raw, want) {
		t.Fatalf("report_json %s", raw)
	}
}

func nodeSummary(t *testing.T, s *Store, id string) string {
	t.Helper()
	n, err := s.GetNode(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return n.Summary
}

func approvedScene(t *testing.T, s *Store, chapter *domain.Node, scene domain.Node) {
	t.Helper()
	setDraft(t, s, scene.ID, "Testo di "+scene.Title)
	got, err := s.GetNode(context.Background(), scene.ID)
	if err != nil {
		t.Fatal(err)
	}
	var active string
	if got.ActiveRevisionID != nil {
		active = *got.ActiveRevisionID
	}
	_, rev, err := s.ApproveScene(context.Background(), scene.ID, active)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := s.SaveSceneSummary(context.Background(), scene.ID, rev.ID, "Riassunto di "+scene.Title); err != nil || !ok {
		t.Fatalf("%v %v", ok, err)
	}
	if chapter != nil {
		used, err := s.ChapterSceneSummaries(context.Background(), chapter.ID)
		if err != nil {
			t.Fatal(err)
		}
		if ok, err := s.SaveChapterSummary(context.Background(), chapter.ID, "Riassunto capitolo", used); err != nil || !ok {
			t.Fatalf("%v %v", ok, err)
		}
	}
}

func TestApproveSceneFreezesTheTextAndChecksTheBase(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	setDraft(t, s, sc.ID, "Testo umano.")

	// Wrong base: nothing changes.
	if _, _, err := s.ApproveScene(ctx, sc.ID, "stale"); !errors.Is(err, domain.ErrStaleBase) {
		t.Fatalf("got %v", err)
	}
	n, _ := s.GetNode(ctx, sc.ID)
	if n.Status != domain.StatusDraft || count(t, s, "SELECT COUNT(*) FROM scene_revisions") != 0 {
		t.Fatalf("a stale approval must change nothing: %+v", n)
	}
	// No active revision yet: the empty base matches, and the draft is frozen.
	node, rev, err := s.ApproveScene(ctx, sc.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if node.Status != domain.StatusApproved || rev.AuthorType != domain.AuthorHuman || rev.ContentMD != "Testo umano." ||
		node.ActiveRevisionID == nil || *node.ActiveRevisionID != rev.ID {
		t.Fatalf("node %+v rev %+v", node, rev)
	}
	// Approving again with the same text adds no duplicate revision.
	node2, rev2, err := s.ApproveScene(ctx, sc.ID, rev.ID)
	if err != nil || rev2.ID != rev.ID || node2.Status != domain.StatusApproved {
		t.Fatalf("%+v %+v %v", node2, rev2, err)
	}
	if n := count(t, s, "SELECT COUNT(*) FROM scene_revisions"); n != 1 {
		t.Fatalf("%d revisions", n)
	}
	// Text typed after the approval is frozen as a new revision by the next one.
	setDraft(t, s, sc.ID, "Testo corretto.")
	_, rev3, err := s.ApproveScene(ctx, sc.ID, rev.ID)
	if err != nil || rev3.ID == rev.ID || rev3.ContentMD != "Testo corretto." {
		t.Fatalf("%+v %v", rev3, err)
	}
	if _, _, err := s.ApproveScene(ctx, "missing", ""); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("got %v", err)
	}
}

func TestSummariesFollowTheApprovedStatus(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, s1 := mustScene(t, s, "S1")
	s2 := mustNode(t, s, &ch.ID, domain.NodeScene, "S2")
	approvedScene(t, s, &ch, s1)

	// A summary is only written to an approved scene.
	if ok, err := s.SaveSceneSummary(ctx, s2.ID, "", "no"); err != nil || ok {
		t.Fatalf("draft scene: %v %v", ok, err)
	}
	if nodeSummary(t, s, s2.ID) != "" {
		t.Fatal("summary written to a draft scene")
	}
	if _, err := s.SaveChapterSummary(ctx, s1.ID, "x", nil); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("a scene is not a chapter: %v", err)
	}

	// Automatic transitions that leave Approved clear scene and chapter.
	if err := s.TransitionScene(ctx, s1.ID, domain.StatusNeedsRevision); err != nil {
		t.Fatal(err)
	}
	if nodeSummary(t, s, s1.ID) != "" || nodeSummary(t, s, ch.ID) != "" {
		t.Fatalf("summaries must be invalidated: %q %q", nodeSummary(t, s, s1.ID), nodeSummary(t, s, ch.ID))
	}
	n, _ := s.GetNode(ctx, s1.ID)
	if n.Status != domain.StatusNeedsRevision {
		t.Fatalf("status %s", n.Status)
	}
}

func TestManualStatusChangeAlsoInvalidatesSummaries(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, sc := mustScene(t, s, "S")
	approvedScene(t, s, &ch, sc)
	draft := domain.StatusDraft
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Status: &draft}); err != nil {
		t.Fatal(err)
	}
	if nodeSummary(t, s, sc.ID) != "" || nodeSummary(t, s, ch.ID) != "" {
		t.Fatal("summaries must be invalidated by a manual reopen")
	}
	// A title edit on an approved scene keeps them.
	approvedScene(t, s, &ch, sc)
	title := "Nuovo titolo"
	if _, err := s.UpdateNode(ctx, domain.UpdateNodeInput{ID: sc.ID, Title: &title}); err != nil {
		t.Fatal(err)
	}
	if nodeSummary(t, s, sc.ID) == "" || nodeSummary(t, s, ch.ID) == "" {
		t.Fatal("a title edit must keep the summaries")
	}
}

func TestTransitionSceneRules(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, sc := mustScene(t, s, "S")
	if err := s.TransitionScene(ctx, sc.ID, domain.StatusApproved); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("approval has its own entry point: %v", err)
	}
	if err := s.TransitionScene(ctx, sc.ID, "bogus"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("got %v", err)
	}
	if err := s.TransitionScene(ctx, ch.ID, domain.StatusInReview); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("a chapter is not a scene: %v", err)
	}
	if err := s.TransitionScene(ctx, "missing", domain.StatusInReview); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("got %v", err)
	}
	if err := s.TransitionScene(ctx, sc.ID, domain.StatusInReview); err != nil {
		t.Fatal(err)
	}
	if err := s.TransitionScene(ctx, sc.ID, domain.StatusInReview); err != nil { // idempotent
		t.Fatal(err)
	}
	n, _ := s.GetNode(ctx, sc.ID)
	if n.Status != domain.StatusInReview {
		t.Fatalf("status %s", n.Status)
	}
	// The status change never creates revisions.
	if count(t, s, "SELECT COUNT(*) FROM scene_revisions") != 0 {
		t.Fatal("a transition must not snapshot")
	}
}

func TestChapterSceneSummariesAndRollingContext(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, s1 := mustScene(t, s, "S1")
	s2 := mustNode(t, s, &ch.ID, domain.NodeScene, "S2")
	s3 := mustNode(t, s, &ch.ID, domain.NodeScene, "S3")
	s4 := mustNode(t, s, &ch.ID, domain.NodeScene, "S4")
	approvedScene(t, s, nil, s1)
	approvedScene(t, s, nil, s3)
	setSummary(t, s, s2.ID, "stale summary of a draft scene") // not approved: ignored
	_ = s4

	got, err := s.ChapterSceneSummaries(ctx, ch.ID)
	if err != nil || len(got) != 2 || got[0].ID != s1.ID || got[1].ID != s3.ID {
		t.Fatalf("%+v %v", got, err)
	}
	// The packer gets the approved scenes before the current one, in order.
	sc, err := s.LoadSceneContext(ctx, s4.ID)
	if err != nil {
		t.Fatal(err)
	}
	if sc.ChapterTitle != "Capitolo" || len(sc.SceneSummaries) != 2 || sc.SceneSummaries[0].ID != s1.ID || sc.SceneSummaries[1].ID != s3.ID {
		t.Fatalf("context: %+v", sc.SceneSummaries)
	}
	for _, ss := range sc.SceneSummaries {
		if ss.ID == s4.ID {
			t.Fatal("the scene itself must not be in its rolling summary")
		}
	}
	first, err := s.LoadSceneContext(ctx, s1.ID)
	if err != nil || len(first.SceneSummaries) != 0 || first.SceneSummaries == nil {
		t.Fatalf("%+v %v", first.SceneSummaries, err)
	}
	// Scenes of other chapters do not leak into the scene summaries.
	_, _, other := mustScene(t, s, "Altrove")
	oc, _ := s.LoadSceneContext(ctx, other.ID)
	if len(oc.SceneSummaries) != 0 {
		t.Fatalf("%+v", oc.SceneSummaries)
	}
}

func TestSaveSceneSummaryRequiresTheActiveRevision(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	setDraft(t, s, sc.ID, "Testo uno.")
	_, rev1, err := s.ApproveScene(ctx, sc.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	// The author edits and approves again: the text of rev1 is old.
	setDraft(t, s, sc.ID, "Testo due.")
	_, rev2, err := s.ApproveScene(ctx, sc.ID, rev1.ID)
	if err != nil || rev2.ID == rev1.ID {
		t.Fatalf("%+v %v", rev2, err)
	}
	if ok, err := s.SaveSceneSummary(ctx, sc.ID, rev1.ID, "vecchio"); err != nil || ok {
		t.Fatalf("old revision: %v %v", ok, err)
	}
	if nodeSummary(t, s, sc.ID) != "" {
		t.Fatal("summary of an old text was written")
	}
	if ok, err := s.SaveSceneSummary(ctx, sc.ID, rev2.ID, "nuovo"); err != nil || !ok {
		t.Fatalf("active revision: %v %v", ok, err)
	}
}

func TestSaveChapterSummaryDropsAStaleSet(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, ch, s1 := mustScene(t, s, "S1")
	s2 := mustNode(t, s, &ch.ID, domain.NodeScene, "S2")
	approvedScene(t, s, nil, s1)
	approvedScene(t, s, nil, s2)
	used, err := s.ChapterSceneSummaries(ctx, ch.ID)
	if err != nil || len(used) != 2 {
		t.Fatalf("%v %v", used, err)
	}
	// A scene is reopened between the read and the save.
	if err := s.TransitionScene(ctx, s2.ID, domain.StatusNeedsRevision); err != nil {
		t.Fatal(err)
	}
	if ok, err := s.SaveChapterSummary(ctx, ch.ID, "stale", used); err != nil || ok {
		t.Fatalf("reopened scene: %v %v", ok, err)
	}
	if nodeSummary(t, s, ch.ID) != "" {
		t.Fatal("stale chapter summary written")
	}
	// Re-approved with a different summary: same IDs, different content.
	approvedScene(t, s, nil, s2)
	if ok, _ := s.SaveSceneSummary(ctx, s2.ID, activeRev(t, s, s2.ID), "Altro."); !ok {
		t.Fatal("setup")
	}
	if ok, err := s.SaveChapterSummary(ctx, ch.ID, "stale", used); err != nil || ok {
		t.Fatalf("changed summary: %v %v", ok, err)
	}
	// The up-to-date set is saved.
	fresh, _ := s.ChapterSceneSummaries(ctx, ch.ID)
	if ok, err := s.SaveChapterSummary(ctx, ch.ID, "ok", fresh); err != nil || !ok || nodeSummary(t, s, ch.ID) != "ok" {
		t.Fatalf("fresh: %v %v", ok, err)
	}
}

func activeRev(t *testing.T, s *Store, sceneID string) string {
	t.Helper()
	n, err := s.GetNode(context.Background(), sceneID)
	if err != nil || n.ActiveRevisionID == nil {
		t.Fatalf("%+v %v", n, err)
	}
	return *n.ActiveRevisionID
}
