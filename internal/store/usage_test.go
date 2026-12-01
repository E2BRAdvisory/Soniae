package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

func TestRecordUsagePersistsM7Fields(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	err := s.RecordUsage(ctx, domain.UsageRecord{
		JobID: "j", Role: domain.RoleReviewer, ProviderID: "p1", Model: "m", TokensIn: 10, TokensOut: 5,
		TokensCached: 4, CacheWriteTokens: 3, TTFTMs: 120, DurationMs: 900,
	})
	if err != nil {
		t.Fatal(err)
	}
	var prov string
	var cw, dur int
	if err := s.db.QueryRow(`SELECT provider_id, tokens_cache_write, duration_ms FROM llm_usage`).Scan(&prov, &cw, &dur); err != nil {
		t.Fatal(err)
	}
	if prov != "p1" || cw != 3 || dur != 900 {
		t.Errorf("row = %q %d %d", prov, cw, dur)
	}
	for name, bad := range map[string]domain.UsageRecord{
		"cache write": {JobID: "j", Role: domain.RoleWriter, CacheWriteTokens: -1},
		"duration":    {JobID: "j", Role: domain.RoleWriter, DurationMs: -1},
	} {
		if err := s.RecordUsage(ctx, bad); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("%s: %v, want ErrInvalidInput", name, err)
		}
	}
}

func TestUsageSummaryAndRecent(t *testing.T) {
	ctx := context.Background()
	s := newStore(t)
	_, _, sc := mustScene(t, s, "S")
	base := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)
	record := func(at time.Time, u domain.UsageRecord) {
		t.Helper()
		s.now = func() time.Time { return at }
		if err := s.RecordUsage(ctx, u); err != nil {
			t.Fatal(err)
		}
	}
	record(base, domain.UsageRecord{
		JobID: "j1", SceneID: sc.ID, Role: domain.RoleWriter, ProviderID: "p1", Model: "m1",
		TokensIn: 100, TokensOut: 50, TokensCached: 10, CacheWriteTokens: 5, TTFTMs: 100, DurationMs: 1000,
	})
	record(base.Add(time.Hour), domain.UsageRecord{
		JobID: "j2", SceneID: sc.ID, Role: domain.RoleWriter, ProviderID: "p1", Model: "m1",
		TokensIn: 200, TokensOut: 70, TokensCached: 20, CacheWriteTokens: 0, TTFTMs: 300, DurationMs: 3000,
	})
	// A structured call: no TTFT, which must not drag the average down.
	record(base.Add(2*time.Hour), domain.UsageRecord{
		JobID: "j2", SceneID: sc.ID, Role: domain.RoleReviewer, ProviderID: "p2", Model: "m2",
		TokensIn: 40, TokensOut: 10, DurationMs: 500,
	})

	all, err := s.UsageSummary(ctx, time.Time{})
	if err != nil || len(all) != 2 {
		t.Fatalf("summary = %+v, %v", all, err)
	}
	// Ordered by role: reviewer, writer.
	rev, wr := all[0], all[1]
	if rev.Role != domain.RoleReviewer || rev.ProviderID != "p2" || rev.Calls != 1 || rev.AvgTTFTMs != 0 || rev.AvgDurationMs != 500 {
		t.Errorf("reviewer totals = %+v", rev)
	}
	if wr.Role != domain.RoleWriter || wr.Calls != 2 || wr.TokensIn != 300 || wr.TokensOut != 120 || wr.TokensCached != 30 ||
		wr.TokensCacheWrite != 5 || wr.AvgTTFTMs != 200 || wr.AvgDurationMs != 2000 || !wr.LastAt.Equal(base.Add(time.Hour)) {
		t.Errorf("writer totals = %+v", wr)
	}

	since, err := s.UsageSummary(ctx, base.Add(30*time.Minute))
	if err != nil || len(since) != 2 || since[1].Calls != 1 || since[1].TokensIn != 200 {
		t.Errorf("since = %+v, %v", since, err)
	}
	none, err := s.UsageSummary(ctx, base.Add(24*time.Hour))
	if err != nil || none == nil || len(none) != 0 {
		t.Errorf("none = %#v, %v", none, err)
	}

	recent, err := s.RecentUsage(ctx, 2)
	if err != nil || len(recent) != 2 {
		t.Fatalf("recent = %+v, %v", recent, err)
	}
	if recent[0].Role != domain.RoleReviewer || recent[0].SceneID != sc.ID || recent[0].ProviderID != "p2" || !recent[0].CreatedAt.Equal(base.Add(2*time.Hour)) ||
		recent[1].JobID != "j2" || recent[1].TTFTMs != 300 || recent[1].TokensCacheWrite != 0 || recent[1].ID == "" {
		t.Errorf("recent = %+v", recent)
	}
	// A deleted scene leaves a NULL scene_id: listed with an empty sceneId.
	if err := s.DeleteNode(ctx, sc.ID); err != nil {
		t.Fatal(err)
	}
	if recent, _ = s.RecentUsage(ctx, 0); len(recent) != 3 || recent[0].SceneID != "" {
		t.Errorf("after delete = %+v", recent)
	}
}

// A project created by the first release (schema 1) opens, migrates and keeps
// its usage rows with neutral defaults.
func TestMigrateUsageFromSchema1(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "old.soniae")
	db, err := sql.Open(driverName, path)
	if err != nil {
		t.Fatal(err)
	}
	ms, err := loadMigrations()
	if err != nil || len(ms) < 2 {
		t.Fatalf("migrations = %d, %v", len(ms), err)
	}
	if _, err := db.ExecContext(ctx, `CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	if err := applyMigration(ctx, db, ms[0], "2026-01-01T00:00:00Z"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, fmt.Sprintf("PRAGMA application_id = %d", applicationID)); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, `INSERT INTO llm_usage (id, job_id, role, model, tokens_in, tokens_out, ttft_ms)
		VALUES ('old', 'j', 'writer', 'm', 7, 8, 90)`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := Open(ctx, path)
	if err != nil {
		t.Fatalf("open schema 1: %v", err)
	}
	defer s.Close()
	if v := count(t, s, "PRAGMA user_version"); v != len(ms) {
		t.Errorf("user_version = %d, want %d", v, len(ms))
	}
	sum, err := s.UsageSummary(ctx, time.Time{})
	if err != nil || len(sum) != 1 || sum[0].ProviderID != "" || sum[0].TokensIn != 7 || sum[0].TokensCacheWrite != 0 || sum[0].AvgTTFTMs != 90 {
		t.Errorf("old row = %+v, %v", sum, err)
	}
	if err := s.RecordUsage(ctx, domain.UsageRecord{JobID: "j2", Role: domain.RoleWriter, ProviderID: "p", Model: "m", DurationMs: 5}); err != nil {
		t.Errorf("record after migration: %v", err)
	}
}
