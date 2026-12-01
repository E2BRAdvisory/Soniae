/**
 * Index where the next paragraph starts (blank-line run followed by text), or -1.
 * A run that reaches the end of the text stays in the tail: more newlines may follow.
 */
const PARAGRAPH_BREAK = /\n{2,}(?=[^\n])/;

/**
 * Paragraph-wise text writer: closed paragraphs are never touched again, only the tail
 * (the paragraph being written) is updated per batch, so the browser re-lays out one
 * paragraph instead of the whole proposal. Newlines stay inside the text nodes, so the
 * textContent of the host is exactly the streamed text.
 */
export function createParagraphWriter(host: HTMLElement) {
  const parts: { el: HTMLElement; node: Text }[] = [];
  let tailStart = 0;
  let written = "";
  const append = (text: string) => {
    const el = document.createElement("span");
    el.style.display = "block";
    const node = document.createTextNode(text);
    el.appendChild(node);
    host.appendChild(el);
    parts.push({ el, node });
  };
  const clear = () => {
    for (const p of parts) p.el.remove();
    parts.length = 0;
    tailStart = 0;
    written = "";
  };
  return {
    write(text: string) {
      // The text only grows while a pass runs; a text that does not continue the one already
      // written (reset, shorter or replaced) starts over. startsWith is a linear scan: fine per batch.
      if (!text.startsWith(written)) clear();
      written = text;
      if (parts.length === 0) append("");
      let tail = text.slice(tailStart);
      for (let m = PARAGRAPH_BREAK.exec(tail); m; m = PARAGRAPH_BREAK.exec(tail)) {
        const end = m.index + m[0].length;
        parts[parts.length - 1].node.data = tail.slice(0, end);
        tailStart += end;
        tail = tail.slice(end);
        append("");
      }
      const last = parts[parts.length - 1].node;
      if (last.data !== tail) last.data = tail;
    },
    dispose: clear,
  };
}
