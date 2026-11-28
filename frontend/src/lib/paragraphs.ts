/**
 * Paragraph repair for AI text. Some models separate paragraphs with a single
 * newline. CommonMark joins such lines into one paragraph (the proposal view,
 * and the editor after accepting, would lose the paragraph breaks), so a text
 * that has line breaks between prose lines and no blank line at all gets a
 * blank line between those lines.
 *
 * Only plain prose lines are separated: headings, lists, quotes, rules,
 * tables and fenced code are left exactly as they are. A text that already has
 * a blank line is trusted and returned unchanged. Idempotent.
 */

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^\s{0,3}#{1,6}(\s|$)/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const BULLET = /^\s{0,3}[-*+]\s/;
const ORDERED = /^\s{0,3}\d+[.)]\s/;
const TABLE = /^\s{0,3}\|/;
const INDENTED = /^( {4}|\t)/;

function isProse(line: string): boolean {
  return !(
    HEADING.test(line) ||
    RULE.test(line) ||
    QUOTE.test(line) ||
    BULLET.test(line) ||
    ORDERED.test(line) ||
    TABLE.test(line) ||
    INDENTED.test(line)
  );
}

/** Turns single newlines between prose lines into paragraph separators. */
export function splitSingleNewlines(md: string): string {
  const text = md.replace(/\r\n?/g, "\n");
  if (!text.includes("\n") || /\n[ \t]*\n/.test(text)) return md;
  const out: string[] = [];
  let fence: string | null = null;
  let prevProse = false;
  for (const line of text.split("\n")) {
    const f = line.match(FENCE);
    if (fence !== null) {
      out.push(line);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
      prevProse = false;
      continue;
    }
    if (f) {
      fence = f[1];
      out.push(line);
      prevProse = false;
      continue;
    }
    const prose = isProse(line);
    if (prose && prevProse) out.push("");
    out.push(line);
    prevProse = prose;
  }
  return out.join("\n");
}
