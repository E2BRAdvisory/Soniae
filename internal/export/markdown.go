package export

import (
	"fmt"
	"io"
	"regexp"
	"strings"
)

const mdSceneBreak = "* * *"

// WriteMarkdown writes m as one Markdown document: title page, index, then
// parts, chapters and scenes. The scene text is copied as written, except that
// its own headings are lowered below the structural ones (see demoteHeadings)
// and an unclosed code fence is closed. Headings:
// the title is level 1, parts and chapters follow one level below their
// structural level, so a book with titled acts uses ## and ###.
func WriteMarkdown(w io.Writer, m Manuscript) error {
	var b strings.Builder
	partLvl, chapLvl := partLevel+1, m.chapterLevel()+1
	sceneLvl := chapLvl + 1

	fmt.Fprintf(&b, "# %s\n\n", mdEscape(m.Title))
	if m.Subtitle != "" {
		fmt.Fprintf(&b, "*%s*\n\n", mdEscape(m.Subtitle))
	}
	if m.Author != "" {
		fmt.Fprintf(&b, "%s\n\n", mdEscape(m.Author))
	}
	fmt.Fprintf(&b, "%s\n\n---\n\n", m.dateText())

	b.WriteString("## Indice\n\n")
	for _, p := range m.Parts {
		indent := ""
		if p.Title != "" {
			fmt.Fprintf(&b, "- %s\n", mdEscape(p.Title))
			indent = "  "
		}
		for _, c := range p.Chapters {
			fmt.Fprintf(&b, "%s- %s\n", indent, mdEscape(c.Title))
		}
	}
	b.WriteString("\n---\n\n")

	heading := func(level int, title string) {
		fmt.Fprintf(&b, "%s %s\n\n", strings.Repeat("#", min(level, 6)), mdEscape(title))
	}
	for _, p := range m.Parts {
		if p.Title != "" {
			heading(partLvl, p.Title)
		}
		for _, c := range p.Chapters {
			heading(chapLvl, c.Title)
			for i, s := range c.Scenes {
				switch {
				case s.Title != "":
					heading(sceneLvl, s.Title)
				case i > 0:
					b.WriteString(mdSceneBreak + "\n\n")
				}
				base := chapLvl // same offset as the DOCX and EPUB writers (one level deeper here: the title is H1)
				if s.Title != "" {
					base++
				}
				b.WriteString(demoteHeadings(s.Markdown, base))
				b.WriteString("\n\n")
			}
		}
	}
	out := strings.TrimRight(b.String(), "\n") + "\n"
	_, err := io.WriteString(w, out)
	return err
}

var (
	mdATX     = regexp.MustCompile(`^( {0,3})(#{1,6})([ \t]+|$)(.*)$`)
	mdFence   = regexp.MustCompile("^ {0,3}(`{3,}|~{3,})(.*)$")
	mdSetext  = regexp.MustCompile(`^ {0,3}(=+|-+)[ \t]*$`)
	mdBlockLn = regexp.MustCompile(`^ {0,3}(>|[-+*][ \t]|\d{1,9}[.)][ \t])`)
)

// isThematicBreak reports a line of three or more -, * or _ (spaces allowed).
func isThematicBreak(ln string) bool {
	s := strings.NewReplacer(" ", "", "\t", "").Replace(ln)
	if len(s) < 3 || strings.HasPrefix(ln, "    ") || strings.Trim(s, s[:1]) != "" {
		return false
	}
	return s[0] == '-' || s[0] == '*' || s[0] == '_'
}

// demoteHeadings lowers the headings written inside a scene by offset levels
// (capped at 6), so that a "# Title" in the text never competes with the book
// structure. ATX and setext headings are handled (a setext heading becomes an
// ATX one); lines inside fenced code blocks are left alone, and a fence still
// open at the end of the text is closed so it cannot swallow what follows.
// Headings nested in block quotes or list items are not touched.
func demoteHeadings(src string, offset int) string {
	lines := strings.Split(src, "\n")
	out := make([]string, 0, len(lines)+1)
	var para []string // pending paragraph lines (possible setext content)
	flush := func() {
		out = append(out, para...)
		para = para[:0]
	}
	var fenceMark string // opening fence of the current code block, "" when outside
	for _, ln := range lines {
		if fenceMark != "" {
			out = append(out, ln)
			if m := mdFence.FindStringSubmatch(ln); m != nil && m[1][0] == fenceMark[0] && len(m[1]) >= len(fenceMark) && strings.TrimSpace(m[2]) == "" {
				fenceMark = ""
			}
			continue
		}
		if m := mdFence.FindStringSubmatch(ln); m != nil && (m[1][0] != '`' || !strings.ContainsRune(m[2], '`')) {
			flush()
			fenceMark = m[1]
			out = append(out, ln)
			continue
		}
		if m := mdATX.FindStringSubmatch(ln); m != nil {
			flush()
			out = append(out, m[1]+strings.Repeat("#", min(len(m[2])+offset, 6))+m[3]+m[4])
			continue
		}
		if m := mdSetext.FindStringSubmatch(ln); m != nil && len(para) > 0 {
			level := 1
			if m[1][0] == '-' {
				level = 2
			}
			for i := range para {
				para[i] = strings.TrimSpace(para[i])
			}
			out = append(out, strings.Repeat("#", min(level+offset, 6))+" "+strings.Join(para, " "))
			para = para[:0]
			continue
		}
		switch {
		case strings.TrimSpace(ln) == "" || mdBlockLn.MatchString(ln) || isThematicBreak(ln):
			flush()
			out = append(out, ln)
		case strings.HasPrefix(ln, "    ") && len(para) == 0:
			out = append(out, ln) // indented code block
		default:
			para = append(para, ln)
		}
	}
	flush()
	if fenceMark != "" {
		out = append(out, fenceMark)
	}
	return strings.Join(out, "\n")
}
