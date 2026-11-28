package llm

import "strings"

const (
	thinkOpen  = "<think>"
	thinkClose = "</think>"
)

// thinkParser splits inline <think>...</think> sections out of streamed
// content. Tags split across chunks (for example "<thi" + "nk>") are held back
// until they can be decided.
type thinkParser struct {
	buf     string
	inThink bool
}

// feed consumes s and returns the visible text and the reasoning found so far.
func (p *thinkParser) feed(s string) (text, reasoning string) {
	p.buf += s
	var tb, rb strings.Builder
	out := func(part string) {
		if p.inThink {
			rb.WriteString(part)
		} else {
			tb.WriteString(part)
		}
	}
	for {
		tag := thinkOpen
		if p.inThink {
			tag = thinkClose
		}
		if i := strings.Index(p.buf, tag); i >= 0 {
			out(p.buf[:i])
			p.buf = p.buf[i+len(tag):]
			p.inThink = !p.inThink
			continue
		}
		keep := partialSuffix(p.buf, tag)
		out(p.buf[:len(p.buf)-keep])
		p.buf = p.buf[len(p.buf)-keep:]
		return tb.String(), rb.String()
	}
}

// flush releases whatever is held back at the end of the stream.
func (p *thinkParser) flush() (text, reasoning string) {
	rest := p.buf
	p.buf = ""
	if p.inThink {
		return "", rest
	}
	return rest, ""
}

// partialSuffix returns the length of the longest proper prefix of tag that
// ends s. The tags are ASCII, so the cut never splits a rune.
func partialSuffix(s, tag string) int {
	for k := min(len(tag)-1, len(s)); k > 0; k-- {
		if strings.HasSuffix(s, tag[:k]) {
			return k
		}
	}
	return 0
}

// stripThink removes <think> sections from a complete string.
func stripThink(s string) string {
	var p thinkParser
	text, _ := p.feed(s)
	rest, _ := p.flush()
	return text + rest
}
