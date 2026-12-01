package export

import (
	"bytes"
	"strings"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

type blockKind int

const (
	bkParagraph blockKind = iota
	bkHeading
	bkQuote
	bkList
	bkRule
)

// run is a span of inline text with its style, or a hard line break.
type run struct {
	text               string
	bold, italic, code bool
	br                 bool
}

// block is the small prose-only document model shared by the DOCX and EPUB
// writers: paragraphs, headings, quotes, lists and rules. Everything else in
// the Markdown source is degraded to plain text (ADR 0010).
type block struct {
	kind     blockKind
	level    int   // heading level 1-6
	runs     []run // paragraph, heading
	children []block
	items    [][]block // list items
	ordered  bool
	start    int
}

var mdParser = goldmark.New().Parser()

// parseBlocks turns scene Markdown into blocks.
func parseBlocks(md string) []block {
	src := []byte(md)
	doc := mdParser.Parse(text.NewReader(src))
	return blocksOf(doc, src)
}

func blocksOf(parent ast.Node, src []byte) []block {
	var out []block
	for c := parent.FirstChild(); c != nil; c = c.NextSibling() {
		switch n := c.(type) {
		case *ast.Paragraph, *ast.TextBlock:
			if runs := inlineRuns(n, src); len(runs) > 0 {
				out = append(out, block{kind: bkParagraph, runs: runs})
			}
		case *ast.Heading:
			out = append(out, block{kind: bkHeading, level: n.Level, runs: inlineRuns(n, src)})
		case *ast.Blockquote:
			out = append(out, block{kind: bkQuote, children: blocksOf(n, src)})
		case *ast.List:
			b := block{kind: bkList, ordered: n.IsOrdered(), start: n.Start}
			if b.start < 1 {
				b.start = 1
			}
			for it := n.FirstChild(); it != nil; it = it.NextSibling() {
				b.items = append(b.items, blocksOf(it, src))
			}
			out = append(out, b)
		case *ast.ThematicBreak:
			out = append(out, block{kind: bkRule})
		case *ast.FencedCodeBlock, *ast.CodeBlock:
			out = appendLines(out, n, src, true)
		case *ast.HTMLBlock:
			out = appendLines(out, n, src, false)
		default:
			if c.HasChildren() {
				out = append(out, blocksOf(c, src)...)
			}
		}
	}
	return out
}

// appendLines degrades a code or HTML block to one paragraph with a hard
// break between its lines.
func appendLines(out []block, n ast.Node, src []byte, code bool) []block {
	var runs []run
	lines := n.Lines()
	for i := range lines.Len() {
		seg := lines.At(i)
		line := strings.TrimRight(string(seg.Value(src)), "\r\n")
		if i > 0 {
			runs = append(runs, run{br: true})
		}
		runs = append(runs, run{text: line, code: code})
	}
	if len(runs) == 0 {
		return out
	}
	return append(out, block{kind: bkParagraph, runs: runs})
}

type style struct{ bold, italic, code bool }

func inlineRuns(n ast.Node, src []byte) []run {
	var runs []run
	collectRuns(n, src, style{}, &runs)
	return mergeRuns(runs)
}

func decode(b []byte) string {
	b = util.UnescapePunctuations(b)
	b = util.ResolveNumericReferences(b)
	b = util.ResolveEntityNames(b)
	return string(b)
}

func collectRuns(parent ast.Node, src []byte, st style, out *[]run) {
	add := func(t string, s style) {
		if t != "" {
			*out = append(*out, run{text: t, bold: s.bold, italic: s.italic, code: s.code})
		}
	}
	for c := parent.FirstChild(); c != nil; c = c.NextSibling() {
		switch n := c.(type) {
		case *ast.Text:
			add(decode(n.Segment.Value(src)), st)
			switch {
			case n.HardLineBreak():
				*out = append(*out, run{br: true})
			case n.SoftLineBreak():
				add(" ", st)
			}
		case *ast.String:
			add(string(n.Value), st)
		case *ast.CodeSpan:
			var buf bytes.Buffer
			for t := n.FirstChild(); t != nil; t = t.NextSibling() {
				if tx, ok := t.(*ast.Text); ok {
					buf.Write(tx.Segment.Value(src))
				}
			}
			cs := st
			cs.code = true
			add(strings.ReplaceAll(buf.String(), "\n", " "), cs)
		case *ast.Emphasis:
			es := st
			if n.Level >= 2 {
				es.bold = true
			} else {
				es.italic = true
			}
			collectRuns(n, src, es, out)
		case *ast.AutoLink:
			add(string(n.Label(src)), st)
		case *ast.RawHTML:
			for i := range n.Segments.Len() {
				seg := n.Segments.At(i)
				add(string(seg.Value(src)), st)
			}
		default:
			collectRuns(c, src, st, out) // links, images (alt text) and the rest
		}
	}
}

// mergeRuns joins adjacent text runs of the same style and trims a trailing
// space or break left by the last line of a paragraph.
func mergeRuns(in []run) []run {
	var out []run
	for _, r := range in {
		if n := len(out); n > 0 && !r.br && !out[n-1].br &&
			out[n-1].bold == r.bold && out[n-1].italic == r.italic && out[n-1].code == r.code {
			out[n-1].text += r.text
			continue
		}
		out = append(out, r)
	}
	for len(out) > 0 && out[len(out)-1].br {
		out = out[:len(out)-1]
	}
	return out
}
