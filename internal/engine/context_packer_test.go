package engine

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"

	"github.com/efremropelato/soniae/internal/domain"
)

func para(n int) string {
	return fmt.Sprintf("Paragraph number %d of the previous scene, with some words in it.", n)
}

func baseContext() domain.SceneContext {
	prev := []string{}
	for i := 1; i <= 6; i++ {
		prev = append(prev, para(i))
	}
	return domain.SceneContext{
		Meta: domain.ProjectMeta{
			Title: "La torre", Genre: "fantasy", POV: "terza persona limitata", Tense: "passato remoto",
			Tone: "cupo", StyleGuide: "Frasi brevi.", Logline: "Una torre che cresce.",
		},
		Settings: domain.ProjectSettings{ContextParagraphs: 3},
		Scene:    domain.Node{ID: "s2", Title: "Il ritorno", BeatPrompt: "Anna torna alla torre."},
		Draft:    domain.Draft{SceneID: "s2"},
		Bible: []domain.BibleEntry{
			{ID: "b1", Category: domain.BibleCharacter, Name: "Anna", Summary: "La protagonista.", Details: json.RawMessage(`{ "eta": 30,
 "occhi": "verdi" }`)},
			{ID: "b2", Category: domain.BibleLocation, Name: "La torre", Summary: "Alta e storta.", Details: json.RawMessage("{}")},
			{ID: "b3", Category: domain.BibleLore, Name: "Il patto", Summary: "Antico accordo."},
			{ID: "b4", Category: domain.BibleTimeline, Name: "Anno 1", Summary: "L'inizio."},
			{ID: "b5", Category: domain.BibleTimeline, Name: "Anno 2", Summary: "La crescita."},
		},
		PreviousScene: &domain.PreviousScene{ID: "s1", Title: "La partenza", ContentMD: strings.Join(prev, "\n\n")},
		ChapterSummaries: []domain.ChapterSummary{
			{ID: "c1", Title: "Capitolo 1", Summary: "Anna lascia il villaggio."},
			{ID: "c2", Title: "Capitolo 2", Summary: "Il viaggio nel bosco."},
		},
	}
}

func profile(window, out int) domain.RoleProfile {
	return domain.RoleProfile{Role: domain.RoleWriter, Model: "m", ContextWindow: window, MaxOutputTokens: out}
}

func TestEstimateTokens(t *testing.T) {
	cases := []struct {
		in   string
		want int
	}{
		{"", 0},
		{"a", 1},
		{strings.Repeat("a", 35), 11},
		{strings.Repeat("a", 350), 110},
		{strings.Repeat("è", 35), 11}, // runes, not bytes
		{strings.Repeat("a", 36), 12},
	}
	for _, c := range cases {
		if got := EstimateTokens(c.in); got != c.want {
			t.Errorf("EstimateTokens(%d runes) = %d, want %d", len([]rune(c.in)), got, c.want)
		}
	}
}

func TestPackWideBudgetKeepsEverything(t *testing.T) {
	sc := baseContext()
	p, rep, err := Pack(sc, profile(100000, 2000))
	if err != nil {
		t.Fatal(err)
	}
	if rep.Trimmed() || len(rep.Excluded) != 0 {
		t.Fatalf("unexpected cuts: %+v", rep.Excluded)
	}
	if rep.ParagraphsIncluded != 3 || rep.SummariesIncluded != 2 || rep.BibleIncluded != 5 {
		t.Fatalf("report: %+v", rep)
	}
	// Only the last 3 paragraphs.
	if strings.Contains(p.User, para(3)) || !strings.Contains(p.User, para(4)) || !strings.Contains(p.User, para(6)) {
		t.Fatalf("wrong paragraph window:\n%s", p.User)
	}
	if rep.BudgetTokens != 98000 || rep.PromptTokens != rep.SystemTokens+rep.UserTokens {
		t.Fatalf("report figures: %+v", rep)
	}
	if !strings.Contains(p.System, "terza persona limitata") || !strings.Contains(p.System, "Frasi brevi.") {
		t.Fatalf("system prompt misses project data:\n%s", p.System)
	}
}

func TestPackDefaultsWindowAndAccountsCustomSystemPrompt(t *testing.T) {
	pr := profile(0, 1000)
	pr.SystemPrompt = strings.Repeat("x", 700)
	_, rep, err := Pack(baseContext(), pr)
	if err != nil {
		t.Fatal(err)
	}
	if rep.ContextWindow != DefaultContextWindow {
		t.Fatalf("window %d", rep.ContextWindow)
	}
	custom := EstimateTokens(pr.SystemPrompt) + messageOverheadTokens
	if rep.CustomSystemTokens != custom || rep.BudgetTokens != DefaultContextWindow-1000-custom {
		t.Fatalf("budget: %+v", rep)
	}
}

func TestPackRequiresBeat(t *testing.T) {
	sc := baseContext()
	sc.Scene.BeatPrompt = "  \n "
	_, _, err := Pack(sc, profile(8192, 1000))
	if !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("got %v", err)
	}
}

func TestPackOmitsEmptySections(t *testing.T) {
	sc := baseContext()
	sc.Bible, sc.ChapterSummaries, sc.PreviousScene = nil, nil, nil
	p, rep, err := Pack(sc, profile(8192, 1000))
	if err != nil {
		t.Fatal(err)
	}
	for _, h := range []string{"Riassunti", "Story Bible", "Fine della scena precedente", "Testo attuale"} {
		if strings.Contains(p.User, h) {
			t.Errorf("section %q must be omitted:\n%s", h, p.User)
		}
	}
	if !strings.Contains(p.User, "## Beat della scena") || rep.PromptTokens == 0 {
		t.Fatalf("beat section missing:\n%s", p.User)
	}
}

func TestPackSectionOrderAndCurrentText(t *testing.T) {
	sc := baseContext()
	sc.Draft.ContentMD = "Testo gia scritto dall'autore."
	p, _, err := Pack(sc, profile(100000, 1000))
	if err != nil {
		t.Fatal(err)
	}
	idx := func(s string) int { return strings.Index(p.User, s) }
	order := []string{"## Riassunti dei capitoli precedenti", "## Schede della Story Bible", "## Fine della scena precedente", "## Testo attuale della scena", "## Beat della scena"}
	last := -1
	for _, h := range order {
		i := idx(h)
		if i < 0 || i < last {
			t.Fatalf("section %q missing or out of order (%d after %d):\n%s", h, i, last, p.User)
		}
		last = i
	}
	if !strings.Contains(p.User, "versione completa della scena") {
		t.Fatal("missing refinement instruction")
	}
}

// fixedCost returns the token cost of the prompt without any optional part.
func fixedCost(t *testing.T, sc domain.SceneContext) int {
	t.Helper()
	bare := sc
	bare.Bible, bare.ChapterSummaries, bare.PreviousScene = nil, nil, nil
	_, rep, err := Pack(bare, profile(1000000, 0))
	if err != nil {
		t.Fatal(err)
	}
	return rep.PromptTokens
}

func TestPackTrimsInDocumentedOrder(t *testing.T) {
	sc := baseContext()
	_, full, err := Pack(sc, profile(1000000, 0))
	if err != nil {
		t.Fatal(err)
	}
	// Shrink the window one token at a time: every exclusion list must be a
	// prefix of the next, and the kinds must come in the documented order.
	var prev []Exclusion
	var seq []Exclusion
	for budget := full.PromptTokens; budget >= fixedCost(t, sc); budget-- {
		_, rep, err := Pack(sc, profile(budget, 0))
		if err != nil {
			t.Fatalf("budget %d: %v", budget, err)
		}
		if rep.PromptTokens > budget {
			t.Fatalf("budget %d exceeded: %d", budget, rep.PromptTokens)
		}
		if len(rep.Excluded) < len(prev) || !slices.Equal(rep.Excluded[:len(prev)], prev) {
			t.Fatalf("cuts are not progressive at budget %d: %v then %v", budget, prev, rep.Excluded)
		}
		prev, seq = rep.Excluded, rep.Excluded
	}
	var got []string
	for _, e := range seq {
		got = append(got, e.Kind+":"+e.Ref)
	}
	want := []string{
		"previous_paragraph:4", "previous_paragraph:5", // oldest first, one is kept
		"chapter_summary:c1", "chapter_summary:c2",
		"bible_entry:b5", "bible_entry:b4", // timeline, last first
		"bible_entry:b3", "bible_entry:b2", "bible_entry:b1", // lore, location, character
		"previous_paragraph:6", // the last paragraph goes last
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("cut order:\n got %v\nwant %v", got, want)
	}
}

func TestPackKeepsLastParagraphWhileCheaperCutsExist(t *testing.T) {
	sc := baseContext()
	_, full, _ := Pack(sc, profile(1000000, 0))
	// Pick a budget that forces paragraph cuts and the summaries but not the
	// Bible nor the last paragraph.
	for budget := full.PromptTokens; budget > 0; budget-- {
		p, rep, err := Pack(sc, profile(budget, 0))
		if err != nil {
			break
		}
		if rep.ParagraphsIncluded == 1 && rep.SummariesIncluded == 0 && rep.BibleIncluded == 5 {
			if !strings.Contains(p.User, para(6)) || strings.Contains(p.User, para(5)) {
				t.Fatalf("wrong paragraph kept:\n%s", p.User)
			}
			return
		}
	}
	t.Fatal("never reached the expected intermediate state")
}

func TestPackOverflowWhenRequiredPartsDoNotFit(t *testing.T) {
	sc := baseContext()
	sc.Draft.ContentMD = strings.Repeat("Una frase lunga. ", 2000) // ~34000 chars
	_, _, err := Pack(sc, profile(4096, 1000))
	if !errors.Is(err, domain.ErrContextOverflow) {
		t.Fatalf("got %v", err)
	}
	for _, want := range []string{"budget", "window 4096", "output 1000"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q lacks %q", err, want)
		}
	}
}

func TestPackOverflowWhenOutputEatsTheWindow(t *testing.T) {
	_, _, err := Pack(baseContext(), profile(2000, 2000))
	if !errors.Is(err, domain.ErrContextOverflow) {
		t.Fatalf("got %v", err)
	}
}

func TestPackIsDeterministic(t *testing.T) {
	sc := baseContext()
	_, full, _ := Pack(sc, profile(1000000, 0))
	pr := profile(full.PromptTokens-120, 0)
	p1, r1, err := Pack(sc, pr)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 20; i++ {
		p2, r2, err := Pack(sc, pr)
		if err != nil || p1 != p2 || !reflect.DeepEqual(r1, r2) {
			t.Fatalf("run %d differs", i)
		}
	}
}

func TestPackDoesNotMutateTheContext(t *testing.T) {
	sc := baseContext()
	before, _ := json.Marshal(sc)
	_, full, _ := Pack(sc, profile(1000000, 0))
	if _, _, err := Pack(sc, profile(full.PromptTokens-150, 0)); err != nil {
		t.Fatal(err)
	}
	after, _ := json.Marshal(sc)
	if string(before) != string(after) {
		t.Fatal("Pack mutated its input")
	}
}

func TestPackZeroContextParagraphs(t *testing.T) {
	sc := baseContext()
	sc.Settings.ContextParagraphs = 0
	p, rep, err := Pack(sc, profile(100000, 0))
	if err != nil || rep.ParagraphsIncluded != 0 || strings.Contains(p.User, "scena precedente") {
		t.Fatalf("err=%v rep=%+v", err, rep)
	}
}
