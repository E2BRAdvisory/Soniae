package export

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/xml"
	"errors"
	"flag"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/efremropelato/soniae/internal/domain"
)

var update = flag.Bool("update", false, "rewrite golden files")

var fixedNow = func() time.Time { return time.Date(2026, 12, 1, 10, 30, 0, 0, time.UTC) }

type fakeSource struct {
	meta  domain.ProjectMeta
	tree  []domain.TreeNode
	texts map[string]string
}

func (f fakeSource) GetMeta(context.Context) (domain.ProjectMeta, error) { return f.meta, nil }
func (f fakeSource) GetTree(context.Context) ([]domain.TreeNode, error)  { return f.tree, nil }
func (f fakeSource) ListDraftTexts(context.Context) (map[string]string, error) {
	return f.texts, nil
}

func node(id string, typ domain.NodeType, title string, st domain.SceneStatus, kids ...domain.TreeNode) domain.TreeNode {
	n := domain.NewTreeNode(domain.Node{ID: id, Type: typ, Title: title, Status: st})
	n.Children = append(n.Children, kids...)
	return n
}

func sampleSource() fakeSource {
	return fakeSource{
		meta: domain.ProjectMeta{ID: "p1", Title: "Il Faro & il <Mare>"},
		tree: []domain.TreeNode{
			node("a1", domain.NodeAct, "Atto Primo", "",
				node("c1", domain.NodeChapter, "L'arrivo", "",
					node("s1", domain.NodeScene, "Alba", domain.StatusApproved),
					node("s2", domain.NodeScene, "Sera", domain.StatusDraft),
				),
				node("c2", domain.NodeChapter, "Vuoto", "",
					node("s3", domain.NodeScene, "Bozza", domain.StatusDraft),
				),
			),
			node("a2", domain.NodeAct, "Atto Secondo", "",
				node("c3", domain.NodeChapter, "", "",
					node("s4", domain.NodeScene, "Notte", domain.StatusApproved),
					node("s5", domain.NodeScene, "Blank", domain.StatusApproved),
				),
			),
		},
		texts: map[string]string{
			"s1": "Era l'**alba** e il faro \"brillava\".\n\nSecondo paragrafo con *enfasi* e un [link](http://x.y).",
			"s2": "> Una citazione.\n\n- uno\n- due\n\n1. primo\n2. secondo\n\n---\n\nRiga uno  \nriga due con `codice`.",
			"s3": "Testo del capitolo vuoto.",
			"s4": "# Titolo interno\n\nCaffè &amp; tè, 5 < 6 > 4.",
			"s5": "  \n ",
		},
	}
}

func compile(t *testing.T, opts Options) Manuscript {
	t.Helper()
	opts.Now = fixedNow
	m, err := Compile(context.Background(), sampleSource(), opts)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func TestCompileFilterAndOrder(t *testing.T) {
	m := compile(t, Options{Statuses: []domain.SceneStatus{domain.StatusApproved}, IncludeActTitles: true, IncludeSceneTitles: true})
	if m.Stats.Scenes != 2 || m.Stats.Chapters != 2 {
		t.Fatalf("stats = %+v, want 2 scenes (s1, s4; s5 is blank) in 2 chapters", m.Stats)
	}
	if len(m.Parts) != 2 || m.Parts[0].Title != "Atto Primo" || m.Parts[1].Title != "Atto Secondo" {
		t.Fatalf("parts = %+v", m.Parts)
	}
	if got := m.Parts[0].Chapters; len(got) != 1 || got[0].Title != "L'arrivo" || got[0].Scenes[0].Title != "Alba" || len(got[0].Scenes) != 1 {
		t.Fatalf("part 1 chapters = %+v (chapter with only drafts must be omitted)", got)
	}
	if got := m.Parts[1].Chapters[0].Title; got != "Capitolo 2" {
		t.Fatalf("untitled chapter = %q, want numbered fallback Capitolo 2", got)
	}
	if m.Stats.Words == 0 {
		t.Fatal("words not counted")
	}
}

func TestCompileAllAndFlat(t *testing.T) {
	m := compile(t, Options{})
	if m.Stats.Scenes != 4 || m.Stats.Chapters != 3 {
		t.Fatalf("stats = %+v", m.Stats)
	}
	if len(m.Parts) != 1 || m.Parts[0].Title != "" || len(m.Parts[0].Chapters) != 3 {
		t.Fatalf("without act titles the chapters must sit in one untitled part: %+v", m.Parts)
	}
	if m.Parts[0].Chapters[0].Scenes[0].Title != "" {
		t.Fatal("scene titles must be dropped when not requested")
	}
	if !strings.HasPrefix(m.ID, "urn:uuid:") || m.Language != "it" {
		t.Fatalf("id=%q lang=%q", m.ID, m.Language)
	}
	if m2 := compile(t, Options{}); m2.ID != m.ID {
		t.Fatal("identifier must be stable")
	}
}

func TestCompileErrors(t *testing.T) {
	_, err := Compile(context.Background(), sampleSource(), Options{Statuses: []domain.SceneStatus{"bogus"}})
	if !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("bogus status: %v", err)
	}
	_, err = Compile(context.Background(), sampleSource(), Options{Statuses: []domain.SceneStatus{domain.StatusNeedsRevision}})
	if !errors.Is(err, domain.ErrNothingToExport) {
		t.Fatalf("empty filter: %v", err)
	}
}

func TestMarkdownGolden(t *testing.T) {
	m := compile(t, Options{IncludeActTitles: true, IncludeSceneTitles: false, Author: "A. Autore", Subtitle: "Un romanzo"})
	var buf bytes.Buffer
	if err := WriteMarkdown(&buf, m); err != nil {
		t.Fatal(err)
	}
	golden := filepath.Join("testdata", "manuscript.md")
	if *update {
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(golden, buf.Bytes(), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(golden)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(buf.Bytes(), want) {
		t.Fatalf("markdown differs from golden (run with -update):\n%s", buf.String())
	}
}

func readZip(t *testing.T, data []byte) (*zip.Reader, map[string]string) {
	t.Helper()
	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	files := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		files[f.Name] = string(b)
	}
	return zr, files
}

func wellFormed(t *testing.T, name, doc string) {
	t.Helper()
	dec := xml.NewDecoder(strings.NewReader(doc))
	dec.Strict = true
	for {
		_, err := dec.Token()
		if errors.Is(err, io.EOF) {
			return
		}
		if err != nil {
			t.Fatalf("%s is not well-formed XML: %v", name, err)
		}
	}
}

func TestDOCX(t *testing.T) {
	m := compile(t, Options{IncludeActTitles: true, IncludeSceneTitles: true, Author: "Zoë & Co"})
	var buf bytes.Buffer
	if err := WriteDOCX(&buf, m); err != nil {
		t.Fatal(err)
	}
	_, files := readZip(t, buf.Bytes())
	for _, name := range []string{
		"[Content_Types].xml", "_rels/.rels", "word/_rels/document.xml.rels",
		"word/document.xml", "word/styles.xml", "docProps/core.xml", "docProps/app.xml",
	} {
		body, ok := files[name]
		if !ok {
			t.Fatalf("missing part %s", name)
		}
		wellFormed(t, name, body)
	}
	doc := files["word/document.xml"]
	for _, want := range []string{
		"Il Faro &amp; il &lt;Mare&gt;", "Atto Primo", "L'arrivo", "Capitolo 3", "Indice",
		"Caffè &amp; tè, 5 &lt; 6 &gt; 4.", "w:anchor=\"_TocC1\"", "w:name=\"_TocC1\"", "w:name=\"_TocP1\"",
		"<w:b/>", "<w:i/>", "Courier New", "w:pStyle w:val=\"Quote\"", "•", "1. ", "w:pBdr", "<w:br/>",
	} {
		if !strings.Contains(doc, want) {
			t.Errorf("document.xml misses %q", want)
		}
	}
	if strings.Contains(doc, "* * *") {
		t.Error("scene break printed although scenes have titles")
	}
	var plain bytes.Buffer
	if err := WriteDOCX(&plain, compile(t, Options{})); err != nil {
		t.Fatal(err)
	}
	if _, pf := readZip(t, plain.Bytes()); !strings.Contains(pf["word/document.xml"], "* * *") {
		t.Error("scene break missing between untitled scenes")
	}
	if !strings.Contains(files["docProps/core.xml"], "Zoë &amp; Co") {
		t.Error("author missing in core.xml")
	}
}

func TestEPUB(t *testing.T) {
	m := compile(t, Options{IncludeActTitles: true, Author: "Autore"})
	var buf bytes.Buffer
	if err := WriteEPUB(&buf, m); err != nil {
		t.Fatal(err)
	}
	zr, files := readZip(t, buf.Bytes())
	first := zr.File[0]
	if first.Name != "mimetype" || first.Method != zip.Store || len(first.Extra) != 0 || first.Flags&0x8 != 0 {
		t.Fatalf("mimetype entry = %q method=%d extra=%d flags=%d", first.Name, first.Method, len(first.Extra), first.Flags)
	}
	if files["mimetype"] != "application/epub+zip" {
		t.Fatalf("mimetype = %q", files["mimetype"])
	}
	for name, body := range files {
		if name == "mimetype" || strings.HasSuffix(name, ".css") {
			continue
		}
		wellFormed(t, name, body)
	}
	opf := files["OEBPS/content.opf"]
	for _, want := range []string{
		"urn:uuid:", "<dc:title>Il Faro &amp; il &lt;Mare&gt;</dc:title>", "<dc:creator>Autore</dc:creator>",
		"<dc:language>it</dc:language>", `property="dcterms:modified">2026-12-01T10:30:00Z`, `properties="nav"`,
	} {
		if !strings.Contains(opf, want) {
			t.Errorf("content.opf misses %q", want)
		}
	}
	if !strings.Contains(files["META-INF/container.xml"], "OEBPS/content.opf") {
		t.Error("container.xml does not point at the OPF")
	}
	// Every manifest item must exist, and the nav must list every part and chapter.
	nav := files["OEBPS/nav.xhtml"]
	for _, f := range []string{"part-001.xhtml", "part-002.xhtml", "chapter-001.xhtml", "chapter-002.xhtml", "chapter-003.xhtml"} {
		if _, ok := files["OEBPS/"+f]; !ok {
			t.Errorf("missing %s", f)
		}
		if !strings.Contains(nav, `href="`+f+`"`) || !strings.Contains(opf, `href="`+f+`"`) {
			t.Errorf("%s missing from nav or manifest", f)
		}
	}
	if !strings.Contains(nav, "Atto Primo") || !strings.Contains(nav, "Capitolo 3") {
		t.Errorf("nav = %s", nav)
	}
	ch1 := files["OEBPS/chapter-001.xhtml"]
	for _, want := range []string{
		"<strong>alba</strong>", "<em>enfasi</em>", "<blockquote>", "<ul><li>", "<ol>", "<hr/>", "<br/>",
		"<code>codice</code>", `class="scene-break"`, "&quot;brillava&quot;",
	} {
		if !strings.Contains(ch1, want) {
			t.Errorf("chapter-001 misses %q\n%s", want, ch1)
		}
	}
	if !strings.Contains(files["OEBPS/chapter-003.xhtml"], "Caffè &amp; tè, 5 &lt; 6 &gt; 4.") {
		t.Error("text not escaped in the last chapter")
	}
	if !strings.Contains(files["OEBPS/title.xhtml"], "Il Faro &amp; il &lt;Mare&gt;") {
		t.Error("title page missing the title")
	}
}

func TestInvalidXMLCharsRemoved(t *testing.T) {
	m := Manuscript{
		ID: "urn:uuid:x", Title: "T\x00itle\x0b", Language: "it", Date: fixedNow(),
		Parts: []Part{{Chapters: []Chapter{{Title: "C\x01h", Scenes: []Scene{{Markdown: "a\x02b \x1f\xef\xbf\xbe\xff c & d"}}}}}},
	}
	var d, e bytes.Buffer
	if err := WriteDOCX(&d, m); err != nil {
		t.Fatal(err)
	}
	if err := WriteEPUB(&e, m); err != nil {
		t.Fatal(err)
	}
	for _, data := range [][]byte{d.Bytes(), e.Bytes()} {
		_, files := readZip(t, data)
		for name, body := range files {
			if name == "mimetype" || strings.HasSuffix(name, ".css") {
				continue
			}
			wellFormed(t, name, body)
			for _, r := range body {
				if !validXMLRune(r) {
					t.Fatalf("%s holds invalid rune %U", name, r)
				}
			}
		}
	}
	if got := cleanXML("a\x00b\x08c\td\n\xffe"); got != "abc\td\ne" {
		t.Fatalf("cleanXML = %q", got)
	}
}

func TestDegradedMarkdown(t *testing.T) {
	bs := parseBlocks("Testo con <span>html</span> e ![alt](i.png).\n\n```go\nx := 1\ny := 2\n```\n\n<div>blocco</div>\n\n## T\n\n\\*non enfasi\\* &copy;")
	if len(bs) < 4 {
		t.Fatalf("blocks = %+v", bs)
	}
	if !strings.Contains(bs[0].runs[0].text, "html") || !strings.Contains(bs[0].runs[0].text, "alt") {
		t.Fatalf("inline degraded wrong: %+v", bs[0].runs)
	}
	last := bs[len(bs)-1].runs[0].text
	if last != "*non enfasi* ©" {
		t.Fatalf("escapes/entities = %q", last)
	}
}

func TestWriteFileAtomic(t *testing.T) {
	dir := t.TempDir()
	m := compile(t, Options{})
	path := filepath.Join(dir, "book.md")
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	n, err := WriteFile(path, FormatMarkdown, m, true)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(path)
	if int64(len(got)) != n || string(got) == "old" {
		t.Fatalf("size = %d, file = %d bytes", n, len(got))
	}

	// A writer that fails midway leaves the old file and no temporary file.
	boom := errors.New("boom")
	_, err = writeAtomic(path, true, func(w io.Writer) error {
		_, _ = w.Write([]byte("partial"))
		return boom
	})
	if !errors.Is(err, boom) || !errors.Is(err, ErrIO) {
		t.Fatalf("err = %v", err)
	}
	after, _ := os.ReadFile(path)
	if !bytes.Equal(after, got) {
		t.Fatal("destination changed after a failed export")
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 1 {
		t.Fatalf("stray files after failure: %v", entries)
	}
}

func TestValidatePath(t *testing.T) {
	dir := t.TempDir()
	for _, bad := range []string{"", "  ", "rel/book.md", filepath.Join(dir, "nope", "book.md"), dir} {
		if _, err := ValidatePath(bad); !errors.Is(err, domain.ErrInvalidInput) {
			t.Errorf("ValidatePath(%q) = %v, want invalid input", bad, err)
		}
	}
	if _, err := ValidatePath(filepath.Join(dir, "ok.md")); err != nil {
		t.Fatal(err)
	}
}

func TestParseFormat(t *testing.T) {
	for _, f := range []string{"md", "docx", "epub"} {
		if _, err := ParseFormat(f); err != nil {
			t.Error(err)
		}
	}
	if _, err := ParseFormat("pdf"); !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatal("pdf must be rejected")
	}
}

// TestEpubcheck validates the EPUB with epubcheck when it is installed.
func TestEpubcheck(t *testing.T) {
	bin, err := exec.LookPath("epubcheck")
	if err != nil {
		t.Skip("epubcheck not in PATH")
	}
	path := filepath.Join(t.TempDir(), "book.epub")
	if _, err := WriteFile(path, FormatEPUB, compile(t, Options{IncludeActTitles: true, Author: "Autore"}), true); err != nil {
		t.Fatal(err)
	}
	if out, err := exec.Command(bin, path).CombinedOutput(); err != nil {
		t.Fatalf("epubcheck: %v\n%s", err, out)
	}
}

func TestDemoteHeadings(t *testing.T) {
	cases := []struct{ name, in, want string }{
		{"atx", "# Uno\n\ntesto\n\n## Due", "### Uno\n\ntesto\n\n#### Due"},
		{"capped", "##### A\n###### B", "###### A\n###### B"},
		{"hash without space is text", "#tag", "#tag"},
		{"setext", "Titolo\n======\n\nSotto\n-----\n\ntesto", "### Titolo\n\n#### Sotto\n\ntesto"},
		{"rule is not setext", "testo\n\n---\n\naltro", "testo\n\n---\n\naltro"},
		{"fence untouched", "```\n# non titolo\n```\n# titolo", "```\n# non titolo\n```\n### titolo"},
		{"tilde fence", "~~~\n# x\n~~~", "~~~\n# x\n~~~"},
		{"unclosed fence is closed", "testo\n```\n# x", "testo\n```\n# x\n```"},
		{"unclosed long fence", "~~~~\ncodice", "~~~~\ncodice\n~~~~"},
		{"short fence does not close", "````\n```\n# x", "````\n```\n# x\n````"},
	}
	for _, c := range cases {
		if got := demoteHeadings(c.in, 2); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

func TestMarkdownSceneHeadingsAndFence(t *testing.T) {
	m := compile(t, Options{IncludeActTitles: true})
	m.Parts[0].Chapters[0].Scenes[0].Markdown = "# Interno\n\n```\ncodice aperto"
	var buf bytes.Buffer
	if err := WriteMarkdown(&buf, m); err != nil {
		t.Fatal(err)
	}
	out := buf.String()
	if strings.Contains(out, "\n# Interno") || !strings.Contains(out, "\n#### Interno") {
		t.Fatalf("scene H1 must sit below the chapter (### + 1):\n%s", out)
	}
	if i := strings.Index(out, "codice aperto\n```\n"); i < 0 {
		t.Fatalf("open fence not closed:\n%s", out)
	}
}

func TestEPUBMimetypeHeader(t *testing.T) {
	var buf bytes.Buffer
	if err := WriteEPUB(&buf, compile(t, Options{})); err != nil {
		t.Fatal(err)
	}
	b := buf.Bytes()
	if string(b[:4]) != "PK\x03\x04" || b[4] != 20 || b[5] != 0 {
		t.Fatalf("local header version needed = %v, want 20", b[4:6])
	}
	if string(b[30:38]) != "mimetype" || b[28] != 0 || b[29] != 0 {
		t.Fatal("mimetype must be first, with no extra field")
	}
	i := bytes.Index(b, []byte("PK\x01\x02"))
	if i < 0 || b[i+6] != 20 || b[i+7] != 0 {
		t.Fatalf("central header version needed wrong (idx %d)", i)
	}
}

func TestDOCXListMarkerKept(t *testing.T) {
	m := compile(t, Options{})
	m.Parts[0].Chapters[0].Scenes[0].Markdown = "- - annidato\n- # Titolo\n- > citazione\n-\n- testo"
	var buf bytes.Buffer
	if err := WriteDOCX(&buf, m); err != nil {
		t.Fatal(err)
	}
	_, files := readZip(t, buf.Bytes())
	doc := files["word/document.xml"]
	if n := strings.Count(doc, ">• <"); n != 8 {
		t.Fatalf("bullets = %d, want 8 (5 items and 1 nested bullet in this scene, 2 in the sample scene s2)\n%s", n, doc)
	}
}

func TestWriteFileOverwrite(t *testing.T) {
	dir := t.TempDir()
	m := compile(t, Options{})
	path := filepath.Join(dir, "book.md")
	if err := os.WriteFile(path, []byte("mio"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := WriteFile(path, FormatMarkdown, m, false); !errors.Is(err, domain.ErrFileExists) {
		t.Fatalf("err = %v, want ErrFileExists", err)
	}
	if got, _ := os.ReadFile(path); string(got) != "mio" {
		t.Fatalf("file changed without overwrite: %q", got)
	}
	if _, err := WriteFile(path, FormatMarkdown, m, true); err != nil {
		t.Fatal(err)
	}
	if got, _ := os.ReadFile(path); string(got) == "mio" {
		t.Fatal("file not replaced")
	}
	if fi, _ := os.Stat(path); runtime.GOOS != "windows" && fi.Mode().Perm() != 0o600 {
		t.Fatalf("mode = %v, want 0600 preserved", fi.Mode().Perm())
	}
	fresh := filepath.Join(dir, "new.md")
	if _, err := WriteFile(fresh, FormatMarkdown, m, false); err != nil {
		t.Fatal(err)
	}
	if fi, _ := os.Stat(fresh); runtime.GOOS != "windows" && fi.Mode().Perm() != 0o644 {
		t.Fatalf("new file mode = %v, want 0644", fi.Mode().Perm())
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 2 {
		t.Fatalf("stray files: %v", entries)
	}
}
