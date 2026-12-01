package export

import (
	"archive/zip"
	"fmt"
	"io"
	"strings"
	"time"
)

const (
	nsW   = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
	nsR   = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
	xmlHd = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` + "\n"
)

// WriteDOCX writes m as a minimal WordprocessingML document: title page,
// index (internal links to the headings, no page numbers, so it never needs a
// field update), then parts, chapters and scenes. Lists are plain indented
// paragraphs with a typed marker: no numbering part is needed.
func WriteDOCX(w io.Writer, m Manuscript) error {
	zw := zip.NewWriter(w)
	parts := []struct{ name, body string }{
		{"[Content_Types].xml", docxContentTypes},
		{"_rels/.rels", docxRootRels},
		{"word/_rels/document.xml.rels", docxDocRels},
		{"word/document.xml", docxDocument(m)},
		{"word/styles.xml", docxStyles},
		{"docProps/core.xml", docxCore(m)},
		{"docProps/app.xml", docxApp(m)},
	}
	for _, p := range parts {
		if err := addZipFile(zw, p.name, []byte(p.body), m.Date); err != nil {
			return err
		}
	}
	return zw.Close()
}

// addZipFile adds a deflated entry.
func addZipFile(zw *zip.Writer, name string, data []byte, mod time.Time) error {
	fw, err := zw.CreateHeader(&zip.FileHeader{Name: name, Method: zip.Deflate, Modified: mod})
	if err != nil {
		return err
	}
	_, err = fw.Write(data)
	return err
}

const docxContentTypes = xmlHd + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
	`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
	`<Default Extension="xml" ContentType="application/xml"/>` +
	`<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
	`<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
	`<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
	`<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
	`</Types>`

const docxRootRels = xmlHd + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
	`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
	`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>` +
	`<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>` +
	`</Relationships>`

const docxDocRels = xmlHd + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
	`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
	`</Relationships>`

func docxCore(m Manuscript) string {
	ts := m.Date.UTC().Format("2006-01-02T15:04:05Z")
	var b strings.Builder
	b.WriteString(xmlHd + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
		`xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" ` +
		`xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`)
	fmt.Fprintf(&b, "<dc:title>%s</dc:title>", esc(m.Title))
	if m.Author != "" {
		fmt.Fprintf(&b, "<dc:creator>%s</dc:creator>", esc(m.Author))
	}
	fmt.Fprintf(&b, "<dc:language>%s</dc:language>", esc(m.Language))
	fmt.Fprintf(&b, `<dcterms:created xsi:type="dcterms:W3CDTF">%s</dcterms:created>`, ts)
	fmt.Fprintf(&b, `<dcterms:modified xsi:type="dcterms:W3CDTF">%s</dcterms:modified>`, ts)
	b.WriteString("</cp:coreProperties>")
	return b.String()
}

func docxApp(m Manuscript) string {
	return xmlHd + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">` +
		`<Application>Soniae</Application>` + fmt.Sprintf("<Words>%d</Words>", m.Stats.Words) + `</Properties>`
}

var docxStyles = xmlHd + `<w:styles xmlns:w="` + nsW + `">` +
	`<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia" w:eastAsia="Georgia" w:cs="Georgia"/>` +
	`<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="it-IT"/></w:rPr></w:rPrDefault>` +
	`<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
	`<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
	`<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
	`<w:pPr><w:spacing w:before="3600" w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:b/><w:sz w:val="64"/><w:szCs w:val="64"/></w:rPr></w:style>` +
	`<w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
	`<w:pPr><w:spacing w:after="240"/><w:jc w:val="center"/></w:pPr><w:rPr><w:i/><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style>` +
	docxHeadingStyle(1, 40) + docxHeadingStyle(2, 34) + docxHeadingStyle(3, 28) +
	docxHeadingStyle(4, 26) + docxHeadingStyle(5, 24) + docxHeadingStyle(6, 24) +
	`<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
	`<w:pPr><w:ind w:left="720" w:right="720"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>` +
	`<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:qFormat/>` +
	`<w:pPr><w:spacing w:after="80"/></w:pPr></w:style>` +
	`<w:style w:type="paragraph" w:styleId="SceneBreak"><w:name w:val="Scene Break"/><w:basedOn w:val="Normal"/>` +
	`<w:pPr><w:spacing w:before="240" w:after="240"/><w:jc w:val="center"/></w:pPr></w:style>` +
	`<w:style w:type="paragraph" w:styleId="TOC1"><w:name w:val="toc 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/></w:pPr></w:style>` +
	`<w:style w:type="paragraph" w:styleId="TOC2"><w:name w:val="toc 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="80"/><w:ind w:left="440"/></w:pPr></w:style>` +
	`</w:styles>`

func docxHeadingStyle(n, size int) string {
	return fmt.Sprintf(`<w:style w:type="paragraph" w:styleId="Heading%d"><w:name w:val="heading %d"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>`+
		`<w:pPr><w:keepNext/><w:spacing w:before="360" w:after="200"/><w:outlineLvl w:val="%d"/></w:pPr>`+
		`<w:rPr><w:b/><w:sz w:val="%d"/><w:szCs w:val="%d"/></w:rPr></w:style>`, n, n, n-1, size, size)
}

// docx builds document.xml.
type docx struct {
	b        strings.Builder
	bm       int
	partLvl  int
	chapLvl  int
	baseHead int // level of the deepest structural heading of the current scene
}

func docxBookmark(kind string, i int) string { return fmt.Sprintf("_Toc%s%d", kind, i) }

func docxDocument(m Manuscript) string {
	d := &docx{}
	d.partLvl, d.chapLvl = partLevel, m.chapterLevel()
	d.b.WriteString(xmlHd + `<w:document xmlns:w="` + nsW + `" xmlns:r="` + nsR + `"><w:body>`)

	// Title page.
	d.para("Title", "", 0, "", plainRuns(m.Title))
	if m.Subtitle != "" {
		d.para("Subtitle", "", 0, "", plainRuns(m.Subtitle))
	}
	if m.Author != "" {
		d.para("Subtitle", "", 0, "", plainRuns(m.Author))
	}
	d.para("Subtitle", "", 0, "", plainRuns(m.dateText()))

	// Index: internal links to the bookmarks of parts and chapters.
	d.para("Heading1", "<w:pageBreakBefore/>", 0, "", plainRuns("Indice"))
	chapNo := 0
	for pi, p := range m.Parts {
		if p.Title != "" {
			d.link("TOC1", docxBookmark("P", pi), p.Title)
		}
		for _, c := range p.Chapters {
			chapNo++
			style := "TOC1"
			if p.Title != "" {
				style = "TOC2"
			}
			d.link(style, docxBookmark("C", chapNo), c.Title)
		}
	}

	// Body.
	chapNo = 0
	for pi, p := range m.Parts {
		if p.Title != "" {
			d.bookmarked(fmt.Sprintf("Heading%d", d.partLvl), docxBookmark("P", pi), p.Title)
		}
		for _, c := range p.Chapters {
			chapNo++
			d.bookmarked(fmt.Sprintf("Heading%d", d.chapLvl), docxBookmark("C", chapNo), c.Title)
			for i, s := range c.Scenes {
				d.baseHead = d.chapLvl
				switch {
				case s.Title != "":
					d.baseHead = d.chapLvl + 1
					d.para(fmt.Sprintf("Heading%d", min(d.baseHead, 6)), "", 0, "", plainRuns(s.Title))
				case i > 0:
					d.para("SceneBreak", "", 0, "", plainRuns("* * *"))
				}
				d.blocks(parseBlocks(s.Markdown), &docxCtx{})
			}
		}
	}
	d.b.WriteString(`<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>` +
		`<w:pgMar w:top="1417" w:right="1134" w:bottom="1417" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>`)
	d.b.WriteString("</w:body></w:document>")
	return d.b.String()
}

func plainRuns(s string) []run { return []run{{text: s}} }

// para writes a paragraph. extra is raw pPr content that must come right
// after pStyle (page break, borders); indent is in 567 twip units; marker,
// when set, is typed before the text with a hanging indent.
func (d *docx) para(style, extra string, indent int, marker string, runs []run) {
	d.b.WriteString("<w:p>")
	d.pPr(style, extra, indent, marker != "")
	if marker != "" {
		d.b.WriteString(docxRun(run{text: marker + " "}))
	}
	d.runs(runs)
	d.b.WriteString("</w:p>")
}

func (d *docx) pPr(style, extra string, indent int, hanging bool) {
	d.b.WriteString("<w:pPr>")
	if style != "" {
		fmt.Fprintf(&d.b, `<w:pStyle w:val="%s"/>`, style)
	}
	d.b.WriteString(extra)
	if indent > 0 {
		if hanging {
			fmt.Fprintf(&d.b, `<w:ind w:left="%d" w:hanging="340"/>`, indent*567)
		} else {
			fmt.Fprintf(&d.b, `<w:ind w:left="%d"/>`, indent*567)
		}
	}
	d.b.WriteString("</w:pPr>")
}

func (d *docx) runs(runs []run) {
	for _, r := range runs {
		d.b.WriteString(docxRun(r))
	}
}

func docxRun(r run) string {
	if r.br {
		return "<w:r><w:br/></w:r>"
	}
	var props string
	if r.code {
		props += `<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>`
	}
	if r.bold {
		props += "<w:b/>"
	}
	if r.italic {
		props += "<w:i/>"
	}
	if props != "" {
		props = "<w:rPr>" + props + "</w:rPr>"
	}
	return "<w:r>" + props + `<w:t xml:space="preserve">` + esc(r.text) + "</w:t></w:r>"
}

// link writes an index entry linking to a bookmark.
func (d *docx) link(style, anchor, title string) {
	d.b.WriteString("<w:p>")
	d.pPr(style, "", 0, false)
	fmt.Fprintf(&d.b, `<w:hyperlink w:anchor="%s" w:history="1">`, anchor)
	d.runs(plainRuns(title))
	d.b.WriteString("</w:hyperlink></w:p>")
}

// bookmarked writes a heading that starts on a new page and carries a
// bookmark for the index.
func (d *docx) bookmarked(style, anchor, title string) {
	d.bm++
	d.b.WriteString("<w:p>")
	d.pPr(style, "<w:pageBreakBefore/>", 0, false)
	fmt.Fprintf(&d.b, `<w:bookmarkStart w:id="%d" w:name="%s"/>`, d.bm, anchor)
	d.runs(plainRuns(title))
	fmt.Fprintf(&d.b, `<w:bookmarkEnd w:id="%d"/></w:p>`, d.bm)
}

// docxCtx carries the nesting state while writing blocks.
type docxCtx struct {
	indent int
	quote  bool
	marker *string // list marker still to type on the next paragraph
}

func (d *docx) blocks(bs []block, c *docxCtx) {
	for _, b := range bs {
		switch b.kind {
		case bkParagraph:
			style := ""
			switch {
			case c.quote:
				style = "Quote"
			case c.indent > 0:
				style = "ListParagraph"
			}
			marker := ""
			if c.marker != nil {
				marker, *c.marker = *c.marker, ""
			}
			d.para(style, "", c.indent, marker, b.runs)
		case bkHeading:
			d.para(fmt.Sprintf("Heading%d", min(d.baseHead+b.level, 6)), "", 0, "", b.runs)
		case bkQuote:
			d.blocks(b.children, &docxCtx{indent: c.indent, quote: true})
		case bkList:
			for i, item := range b.items {
				marker := "•"
				if b.ordered {
					marker = fmt.Sprintf("%d.", b.start+i)
				}
				ic := &docxCtx{indent: c.indent + 1, quote: c.quote, marker: &marker}
				if len(item) == 0 || item[0].kind != bkParagraph {
					// The marker is typed on the first paragraph; when the item
					// starts with a nested list, heading or quote (or is empty)
					// it would be lost, so it gets a paragraph of its own.
					style := "ListParagraph"
					if c.quote {
						style = "Quote"
					}
					d.para(style, "", ic.indent, marker, nil)
					ic.marker = nil
				}
				d.blocks(item, ic)
			}
		case bkRule:
			d.para("", `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="808080"/></w:pBdr>`, 0, "", nil)
		}
	}
}
