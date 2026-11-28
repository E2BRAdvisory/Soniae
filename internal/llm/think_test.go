package llm

import "testing"

func runThink(parts ...string) (text, reasoning string) {
	var p thinkParser
	for _, s := range parts {
		a, b := p.feed(s)
		text += a
		reasoning += b
	}
	a, b := p.flush()
	return text + a, reasoning + b
}

func TestThinkParserSplits(t *testing.T) {
	const full = "intro<think>why è così</think>answer <b>bold</b>"
	// Every way to cut the input in two, and in three, must give the same result.
	for i := 0; i <= len(full); i++ {
		for j := i; j <= len(full); j++ {
			text, reasoning := runThink(full[:i], full[i:j], full[j:])
			if text != "introanswer <b>bold</b>" || reasoning != "why è così" {
				t.Fatalf("split %d/%d: text=%q reasoning=%q", i, j, text, reasoning)
			}
		}
	}
}

func TestThinkParserEdgeCases(t *testing.T) {
	tests := []struct {
		name            string
		parts           []string
		text, reasoning string
	}{
		{"split open tag", []string{"<thi", "nk>r</think>t"}, "t", "r"},
		{"split close tag", []string{"<think>r</th", "ink>t"}, "t", "r"},
		{"unterminated think", []string{"<think>still thinking"}, "", "still thinking"},
		{"false tag start", []string{"a <th", "e end"}, "a <the end", ""},
		{"trailing partial tag flushed", []string{"a <thi"}, "a <thi", ""},
		{"two sections", []string{"<think>a</think>b<think>c</think>d"}, "bd", "ac"},
	}
	for _, tc := range tests {
		text, reasoning := runThink(tc.parts...)
		if text != tc.text || reasoning != tc.reasoning {
			t.Errorf("%s: text=%q reasoning=%q", tc.name, text, reasoning)
		}
	}
}
