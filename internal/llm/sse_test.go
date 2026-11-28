package llm

import (
	"context"
	"errors"
	"io"
	"strings"
	"testing"
	"testing/iotest"
)

func readAll(t *testing.T, r io.Reader) []SSEEvent {
	t.Helper()
	sr := newSSEReader(r)
	var out []SSEEvent
	for {
		ev, err := sr.Next(context.Background())
		if errors.Is(err, io.EOF) {
			return out
		}
		if err != nil {
			t.Fatalf("Next: %v", err)
		}
		out = append(out, ev)
	}
}

func TestSSEParsing(t *testing.T) {
	in := ": keep-alive\r\n\r\n" +
		"event: ping\r\ndata: a\r\ndata: b\r\n\r\n" +
		":comment\n\n" +
		"data:no-space\n\n" +
		"id: 7\nretry: 100\ndata: x\n\n" +
		"data: last-without-blank-line"
	for name, r := range map[string]io.Reader{
		"whole":    strings.NewReader(in),
		"one-byte": iotest.OneByteReader(strings.NewReader(in)),
	} {
		evs := readAll(t, r)
		if len(evs) != 4 {
			t.Fatalf("%s: got %d events: %+v", name, len(evs), evs)
		}
		if evs[0].Event != "ping" || evs[0].Data != "a\nb" {
			t.Errorf("%s: multi-line data: %+v", name, evs[0])
		}
		if evs[1].Data != "no-space" {
			t.Errorf("%s: %+v", name, evs[1])
		}
		if evs[2].ID != "7" || evs[2].Data != "x" {
			t.Errorf("%s: %+v", name, evs[2])
		}
		if evs[3].Data != "last-without-blank-line" {
			t.Errorf("%s: %+v", name, evs[3])
		}
	}
}

func TestSSELongLine(t *testing.T) {
	big := strings.Repeat("x", 300<<10)
	evs := readAll(t, strings.NewReader("data: "+big+"\n\ndata: after\n\n"))
	if len(evs) != 2 || evs[0].Data != big || evs[1].Data != "after" {
		t.Fatalf("long line mishandled: %d events", len(evs))
	}
}

func TestSSERespectsContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := newSSEReader(strings.NewReader("data: x\n\n")).Next(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v", err)
	}
}
