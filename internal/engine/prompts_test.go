package engine

import (
	"flag"
	"os"
	"path/filepath"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

var update = flag.Bool("update", false, "rewrite the golden files")

func golden(t *testing.T, name, got string) {
	t.Helper()
	path := filepath.Join("testdata", name+".golden")
	if *update {
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(got), 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (run with -update to create it)", err)
	}
	if string(want) != got {
		t.Fatalf("%s differs from the golden file.\n--- got ---\n%s\n--- want ---\n%s", name, got, want)
	}
}

func TestGoldenSystemFull(t *testing.T) {
	p, _, err := Pack(baseContext(), profile(100000, 0))
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "system_full", p.System)
}

func TestGoldenSystemMinimal(t *testing.T) {
	sc := baseContext()
	sc.Meta = domain.ProjectMeta{}
	p, _, err := Pack(sc, profile(100000, 0))
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "system_minimal", p.System)
}

func TestGoldenStableFull(t *testing.T) {
	p, _, err := Pack(baseContext(), profile(100000, 0))
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "stable_full", p.Stable)
}

func TestGoldenUserFull(t *testing.T) {
	sc := baseContext()
	sc.Draft.ContentMD = "Anna guardò la torre.\n\nPoi entrò."
	p, _, err := Pack(sc, profile(100000, 0))
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "user_full", p.User)
}

func TestGoldenUserBeatOnly(t *testing.T) {
	sc := baseContext()
	sc.Bible, sc.ChapterSummaries, sc.PreviousScene, sc.Scene.Title = nil, nil, nil, ""
	p, _, err := Pack(sc, profile(100000, 0))
	if err != nil {
		t.Fatal(err)
	}
	golden(t, "user_beat_only", p.User)
}
