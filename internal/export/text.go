package export

import (
	"strconv"
	"strings"
	"unicode/utf8"
)

// validXMLRune reports whether r is allowed in an XML 1.0 document.
func validXMLRune(r rune) bool {
	return r == 0x9 || r == 0xA || r == 0xD ||
		(r >= 0x20 && r <= 0xD7FF) ||
		(r >= 0xE000 && r <= 0xFFFD) ||
		(r >= 0x10000 && r <= 0x10FFFF)
}

// cleanXML drops invalid UTF-8 and the characters XML 1.0 cannot carry
// (control characters, U+FFFE, U+FFFF).
func cleanXML(s string) string {
	if utf8.ValidString(s) {
		ok := true
		for _, r := range s {
			if !validXMLRune(r) {
				ok = false
				break
			}
		}
		if ok {
			return s
		}
	}
	s = strings.ToValidUTF8(s, "")
	return strings.Map(func(r rune) rune {
		if validXMLRune(r) {
			return r
		}
		return -1
	}, s)
}

var xmlEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;", "\"", "&quot;")

// esc makes s safe for XML text and attribute values.
func esc(s string) string { return xmlEscaper.Replace(cleanXML(s)) }

// mdEscaper escapes the characters that would turn a title into Markdown
// markup.
var mdEscaper = strings.NewReplacer(
	"\\", "\\\\", "`", "\\`", "*", "\\*", "_", "\\_", "[", "\\[", "]", "\\]", "<", "\\<", ">", "\\>",
)

func mdEscape(s string) string {
	s = mdEscaper.Replace(oneLine(s))
	if strings.HasPrefix(s, "#") {
		s = "\\" + s
	}
	return s
}

var italianMonths = [...]string{
	"gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno",
	"luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre",
}

// dateText formats the title page date: "1 dicembre 2026" for Italian, ISO
// 8601 otherwise.
func (m Manuscript) dateText() string {
	if strings.HasPrefix(strings.ToLower(m.Language), "it") {
		return strings.Join([]string{strconv.Itoa(m.Date.Day()), italianMonths[m.Date.Month()-1], strconv.Itoa(m.Date.Year())}, " ")
	}
	return m.Date.Format("2006-01-02")
}
