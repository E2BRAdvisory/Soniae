package llm

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
)

// maxSSELine bounds a single SSE line so a hostile server cannot exhaust memory.
const maxSSELine = 16 << 20

// maxSSEEvent bounds the cumulative data of one event (many data lines).
const maxSSEEvent = 4 << 20

// SSEEvent is one dispatched server-sent event.
type SSEEvent struct {
	Event string
	// Data joins multiple data lines with "\n".
	Data string
	ID   string
}

// sseReader parses a text/event-stream. It uses bufio.Reader instead of
// bufio.Scanner so lines longer than 64 KB are fine.
type sseReader struct {
	r *bufio.Reader
}

func newSSEReader(r io.Reader) *sseReader {
	return &sseReader{r: bufio.NewReaderSize(r, 32<<10)}
}

func (s *sseReader) readLine() (string, error) {
	var buf []byte
	for {
		part, isPrefix, err := s.r.ReadLine()
		if err != nil {
			if len(buf) > 0 && errors.Is(err, io.EOF) {
				return string(buf), nil
			}
			return "", err
		}
		buf = append(buf, part...)
		if len(buf) > maxSSELine {
			return "", fmt.Errorf("sse line exceeds %d bytes", maxSSELine)
		}
		if !isPrefix {
			return string(buf), nil
		}
	}
}

// Next returns the next event. It returns io.EOF at a clean end of stream and
// ctx.Err() once ctx is done. Comments (keep-alives), unknown fields and
// events without fields are skipped. A final event without a trailing blank
// line is still delivered.
func (s *sseReader) Next(ctx context.Context) (SSEEvent, error) {
	var ev SSEEvent
	var data []string
	have := false
	size := 0
	finish := func() SSEEvent {
		ev.Data = strings.Join(data, "\n")
		return ev
	}
	for {
		if err := ctx.Err(); err != nil {
			return SSEEvent{}, err
		}
		line, err := s.readLine()
		if err != nil {
			if errors.Is(err, io.EOF) && have {
				return finish(), nil
			}
			return SSEEvent{}, err
		}
		if line == "" {
			if have {
				return finish(), nil
			}
			continue
		}
		if line[0] == ':' {
			continue
		}
		field, value, _ := strings.Cut(line, ":")
		value = strings.TrimPrefix(value, " ")
		switch field {
		case "event":
			ev.Event = value
			have = true
		case "data":
			size += len(value) + 1
			if size > maxSSEEvent {
				return SSEEvent{}, &APIError{Kind: ErrUnavailable, Message: "stream event exceeds the size limit"}
			}
			data = append(data, value)
			have = true
		case "id":
			ev.ID = value
		}
	}
}
