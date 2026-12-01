package export

import (
	"archive/zip"
	"fmt"
	"hash/crc32"
	"io"
	"strings"
	"time"
)

const (
	nsXHTML = "http://www.w3.org/1999/xhtml"
	nsEPUB  = "http://www.idpf.org/2007/ops"
	epubDir = "OEBPS/"
)

// epubItem is a content document of the book.
type epubItem struct {
	file, id, title string
	body            string // XHTML document
	level           int    // 0 = chapter, 1 = part (index nesting)
	partIdx         int
}

// WriteEPUB writes m as an EPUB 3 container: title page, navigation document
// (the index), one XHTML document per part divider and per chapter, and a
// minimal stylesheet.
func WriteEPUB(w io.Writer, m Manuscript) error {
	zw := zip.NewWriter(w)

	// The mimetype entry must be first and stored, with no extra field and
	// no data descriptor, so it is written raw with the sizes precomputed.
	mt := []byte("application/epub+zip")
	d, t := dosDateTime(m.Date)
	mw, err := zw.CreateRaw(&zip.FileHeader{
		Name: "mimetype", Method: zip.Store, CreatorVersion: 20, ReaderVersion: 20, CRC32: crc32.ChecksumIEEE(mt),
		CompressedSize64: uint64(len(mt)), UncompressedSize64: uint64(len(mt)),
		ModifiedDate: d, ModifiedTime: t, //nolint:staticcheck // Modified would add an extra field, forbidden on mimetype
	})
	if err != nil {
		return err
	}
	if _, err := mw.Write(mt); err != nil {
		return err
	}

	titlePage := epubTitlePage(m)
	items := epubItems(m)
	nav := epubNav(m, items)

	files := []struct{ name, body string }{
		{"META-INF/container.xml", epubContainer},
		{epubDir + "content.opf", epubOPF(m, items)},
		{epubDir + "title.xhtml", titlePage},
		{epubDir + "nav.xhtml", nav},
		{epubDir + "style.css", epubCSS},
	}
	for _, it := range items {
		files = append(files, struct{ name, body string }{epubDir + it.file, it.body})
	}
	for _, f := range files {
		if err := addZipFile(zw, f.name, []byte(f.body), m.Date); err != nil {
			return err
		}
	}
	return zw.Close()
}

// dosDateTime converts t to the MS-DOS date and time of a zip header.
func dosDateTime(t time.Time) (date, tm uint16) {
	t = t.UTC()
	y := max(t.Year(), 1980)
	date = uint16((y-1980)<<9 | int(t.Month())<<5 | t.Day()) //nolint:gosec // bounded by the DOS date format
	tm = uint16(t.Hour()<<11 | t.Minute()<<5 | t.Second()/2) //nolint:gosec // bounded by the DOS time format
	return date, tm
}

const epubContainer = xmlHd + `<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">` +
	`<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`

const epubCSS = `body { font-family: serif; line-height: 1.4; margin: 5%; }
h1, h2, h3, h4, h5, h6 { font-family: sans-serif; line-height: 1.2; page-break-after: avoid; }
p { margin: 0 0 0.8em 0; text-align: justify; }
blockquote { margin: 1em 2em; font-style: italic; }
code { font-family: monospace; white-space: pre-wrap; }
hr { margin: 1.5em 0; }
.scene-break { text-align: center; margin: 1.5em 0; }
.part { text-align: center; margin-top: 30%; }
.titlepage { text-align: center; }
.titlepage .title { margin-top: 25%; font-size: 2.4em; }
.titlepage .subtitle { font-style: italic; font-size: 1.3em; }
.titlepage .author, .titlepage .date { font-size: 1.1em; }
nav ol { list-style-type: none; padding-left: 1em; }
`

func xhtmlDoc(m Manuscript, title, body string) string {
	return xmlHd + "<!DOCTYPE html>\n" +
		`<html xmlns="` + nsXHTML + `" xmlns:epub="` + nsEPUB + `" lang="` + esc(m.Language) + `" xml:lang="` + esc(m.Language) + `">` +
		`<head><meta charset="utf-8"/><title>` + esc(title) + `</title><link rel="stylesheet" type="text/css" href="style.css"/></head>` +
		"<body>" + body + "</body></html>\n"
}

func epubTitlePage(m Manuscript) string {
	var b strings.Builder
	b.WriteString(`<section epub:type="titlepage" class="titlepage">`)
	fmt.Fprintf(&b, `<h1 class="title">%s</h1>`, esc(m.Title))
	if m.Subtitle != "" {
		fmt.Fprintf(&b, `<p class="subtitle">%s</p>`, esc(m.Subtitle))
	}
	if m.Author != "" {
		fmt.Fprintf(&b, `<p class="author">%s</p>`, esc(m.Author))
	}
	fmt.Fprintf(&b, `<p class="date">%s</p></section>`, esc(m.dateText()))
	return xhtmlDoc(m, m.Title, b.String())
}

// epubItems builds the part divider and chapter documents in reading order.
func epubItems(m Manuscript) []epubItem {
	partLvl, chapLvl := partLevel, m.chapterLevel()
	var items []epubItem
	chapNo := 0
	for pi, p := range m.Parts {
		if p.Title != "" {
			items = append(items, epubItem{
				file: fmt.Sprintf("part-%03d.xhtml", pi+1), id: fmt.Sprintf("part%d", pi+1), title: p.Title,
				level: 1, partIdx: pi,
				body: xhtmlDoc(m, p.Title, fmt.Sprintf(`<section epub:type="part"><h%d class="part">%s</h%d></section>`, partLvl, esc(p.Title), partLvl)),
			})
		}
		for _, c := range p.Chapters {
			chapNo++
			var b strings.Builder
			b.WriteString(`<section epub:type="chapter">`)
			fmt.Fprintf(&b, "<h%d>%s</h%d>", chapLvl, esc(c.Title), chapLvl)
			for i, s := range c.Scenes {
				base := chapLvl
				switch {
				case s.Title != "":
					base = chapLvl + 1
					fmt.Fprintf(&b, "<h%d>%s</h%d>", min(base, 6), esc(s.Title), min(base, 6))
				case i > 0:
					b.WriteString(`<p class="scene-break">* * *</p>`)
				}
				xhtmlBlocks(&b, parseBlocks(s.Markdown), base)
			}
			b.WriteString("</section>")
			items = append(items, epubItem{
				file: fmt.Sprintf("chapter-%03d.xhtml", chapNo), id: fmt.Sprintf("chapter%d", chapNo), title: c.Title,
				partIdx: pi, body: xhtmlDoc(m, c.Title, b.String()),
			})
		}
	}
	return items
}

func xhtmlBlocks(b *strings.Builder, bs []block, base int) {
	for _, bl := range bs {
		switch bl.kind {
		case bkParagraph:
			b.WriteString("<p>")
			xhtmlRuns(b, bl.runs)
			b.WriteString("</p>")
		case bkHeading:
			n := min(base+bl.level, 6)
			fmt.Fprintf(b, "<h%d>", n)
			xhtmlRuns(b, bl.runs)
			fmt.Fprintf(b, "</h%d>", n)
		case bkQuote:
			b.WriteString("<blockquote>")
			xhtmlBlocks(b, bl.children, base)
			b.WriteString("</blockquote>")
		case bkList:
			tag := "ul"
			if bl.ordered {
				tag = "ol"
				if bl.start != 1 {
					tag = fmt.Sprintf(`ol start="%d"`, bl.start)
				}
			}
			fmt.Fprintf(b, "<%s>", tag)
			for _, item := range bl.items {
				b.WriteString("<li>")
				xhtmlBlocks(b, item, base)
				b.WriteString("</li>")
			}
			b.WriteString("</" + strings.Fields(tag)[0] + ">")
		case bkRule:
			b.WriteString("<hr/>")
		}
	}
}

func xhtmlRuns(b *strings.Builder, runs []run) {
	for _, r := range runs {
		if r.br {
			b.WriteString("<br/>")
			continue
		}
		var open, closeTags string
		if r.bold {
			open += "<strong>"
			closeTags = "</strong>" + closeTags
		}
		if r.italic {
			open += "<em>"
			closeTags = "</em>" + closeTags
		}
		if r.code {
			open += "<code>"
			closeTags = "</code>" + closeTags
		}
		b.WriteString(open + esc(r.text) + closeTags)
	}
}

func epubNav(m Manuscript, items []epubItem) string {
	var b strings.Builder
	b.WriteString(`<nav epub:type="toc" id="toc"><h1>Indice</h1><ol>`)
	// items are in reading order: a part divider, then its chapters.
	openPart := false
	for _, it := range items {
		if it.level == 1 {
			if openPart {
				b.WriteString("</ol></li>")
			}
			fmt.Fprintf(&b, `<li><a href="%s">%s</a><ol>`, it.file, esc(it.title))
			openPart = true
			continue
		}
		fmt.Fprintf(&b, `<li><a href="%s">%s</a></li>`, it.file, esc(it.title))
	}
	if openPart {
		b.WriteString("</ol></li>")
	}
	b.WriteString("</ol></nav>")
	if len(items) > 0 {
		fmt.Fprintf(&b, `<nav epub:type="landmarks" hidden="hidden"><h2>Punti di riferimento</h2><ol>`+
			`<li><a epub:type="titlepage" href="title.xhtml">Frontespizio</a></li>`+
			`<li><a epub:type="toc" href="nav.xhtml">Indice</a></li>`+
			`<li><a epub:type="bodymatter" href="%s">Inizio</a></li></ol></nav>`, items[0].file)
	}
	return xhtmlDoc(m, "Indice", b.String())
}

func epubOPF(m Manuscript, items []epubItem) string {
	var b strings.Builder
	b.WriteString(xmlHd + `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="` + esc(m.Language) + `">`)
	b.WriteString(`<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">`)
	fmt.Fprintf(&b, `<dc:identifier id="bookid">%s</dc:identifier>`, esc(m.ID))
	fmt.Fprintf(&b, "<dc:title>%s</dc:title>", esc(m.Title))
	if m.Author != "" {
		fmt.Fprintf(&b, "<dc:creator>%s</dc:creator>", esc(m.Author))
	}
	fmt.Fprintf(&b, "<dc:language>%s</dc:language>", esc(m.Language))
	fmt.Fprintf(&b, `<meta property="dcterms:modified">%s</meta>`, m.Date.UTC().Format("2006-01-02T15:04:05Z"))
	b.WriteString("</metadata><manifest>")
	b.WriteString(`<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`)
	b.WriteString(`<item id="titlepage" href="title.xhtml" media-type="application/xhtml+xml"/>`)
	b.WriteString(`<item id="css" href="style.css" media-type="text/css"/>`)
	for _, it := range items {
		fmt.Fprintf(&b, `<item id="%s" href="%s" media-type="application/xhtml+xml"/>`, it.id, it.file)
	}
	b.WriteString(`</manifest><spine><itemref idref="titlepage"/><itemref idref="nav"/>`)
	for _, it := range items {
		fmt.Fprintf(&b, `<itemref idref="%s"/>`, it.id)
	}
	b.WriteString("</spine></package>")
	return b.String()
}
