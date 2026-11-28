package domain

import (
	"regexp"
	"strings"
	"unicode"
)

// mdLink matches inline links and images: [text](url) and ![alt](url).
var mdLink = regexp.MustCompile(`!?\[([^\]]*)\]\([^)]*\)`)

// CountWords counts the words of a Markdown text.
//
// Rules: inline links and images count by their text (the URL is dropped);
// a word is a maximal run of Unicode letters, digits and combining marks, so
// Markdown punctuation (#, *, _, >, -, backticks) and em-dashes never count.
// Apostrophes and hyphens separate words: Italian "l'alba" counts as 2
// words, "dell'altra" as 2, and "well-known" as 2.
func CountWords(md string) int {
	text := mdLink.ReplaceAllString(md, "$1")
	n := 0
	inWord := false
	for _, r := range text {
		isWord := unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.IsMark(r)
		if isWord && !inWord {
			n++
		}
		inWord = isWord
	}
	return n
}

// Paragraphs splits Markdown into non-empty paragraphs (blank-line separated).
func Paragraphs(md string) []string {
	out := []string{}
	for _, p := range strings.Split(strings.ReplaceAll(md, "\r\n", "\n"), "\n\n") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}
