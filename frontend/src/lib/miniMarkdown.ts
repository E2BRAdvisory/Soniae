/**
 * Minimal Markdown reader for the AI proposal view (ADR 0003): paragraphs,
 * headings, quotes, lists, rules, emphasis, strong, inline code. The text is
 * only displayed, never edited or saved from here (the saved text is the
 * canonical one from the backend), so a small tolerant parser is enough and
 * avoids a second Milkdown instance. Output is data, rendered by React: no HTML
 * is ever injected.
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "em"; c: Inline[] }
  | { t: "strong"; c: Inline[] }
  | { t: "code"; v: string };

export type Block =
  | { t: "p"; c: Inline[] }
  | { t: "h"; level: number; c: Inline[] }
  | { t: "quote"; c: Block[] }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "hr" };

/**
 * One pass, linear on any input. The content of an emphasis never contains its
 * own delimiter, and a link text and target never contain brackets or
 * parentheses, so an unclosed opener fails after scanning up to the next
 * delimiter instead of to the end of the paragraph (a plain `.+?` made 60k
 * unclosed `*` take over a second).
 */
const INLINE_RE =
  /\\([\\`*_[\]()#+\-.!>])|`([^`]+)`|(\*\*|__)(?=\S)((?:(?!\3).)+?)(?<=\S)\3|(\*|(?<!\w)_)(?=\S)((?:(?!\5).)+?)(?<=\S)\5(?!\w)|\[([^[\]]+)\]\([^()]*\)/g;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  const push = (v: string) => {
    if (!v) return;
    const prev = out[out.length - 1];
    if (prev?.t === "text") prev.v += v;
    else out.push({ t: "text", v });
  };
  for (const m of src.matchAll(INLINE_RE)) {
    const at = m.index ?? 0;
    push(src.slice(last, at));
    if (m[1] !== undefined) push(m[1]);
    else if (m[2] !== undefined) out.push({ t: "code", v: m[2] });
    else if (m[4] !== undefined) out.push({ t: "strong", c: parseInline(m[4]) });
    else if (m[6] !== undefined) out.push({ t: "em", c: parseInline(m[6]) });
    else if (m[7] !== undefined) out.push(...parseInline(m[7]));
    last = at + m[0].length;
  }
  push(src.slice(last));
  return out;
}

const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const BULLET = /^\s{0,3}[-*+]\s+(.*)$/;
const ORDERED = /^\s{0,3}\d+[.)]\s+(.*)$/;

export function parseBlocks(md: string): Block[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", c: parseInline(para.join(" ").trim()) });
    para = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === "") {
      flush();
      continue;
    }
    let m: RegExpMatchArray | null;
    if ((m = line.match(HEADING))) {
      flush();
      blocks.push({ t: "h", level: m[1].length, c: parseInline(m[2]) });
    } else if (RULE.test(line)) {
      flush();
      blocks.push({ t: "hr" });
    } else if (QUOTE.test(line)) {
      flush();
      const inner: string[] = [];
      for (; i < lines.length; i++) {
        const q = lines[i].match(QUOTE);
        if (!q) break;
        inner.push(q[1]);
      }
      i--;
      blocks.push({ t: "quote", c: parseBlocks(inner.join("\n")) });
    } else if (BULLET.test(line) || ORDERED.test(line)) {
      flush();
      const re = BULLET.test(line) ? BULLET : ORDERED;
      const items: Inline[][] = [];
      for (; i < lines.length; i++) {
        const it = lines[i].match(re);
        if (!it) break;
        items.push(parseInline(it[1]));
      }
      i--;
      blocks.push({ t: re === BULLET ? "ul" : "ol", items });
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return blocks;
}
