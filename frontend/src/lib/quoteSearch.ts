/**
 * Search of a Reviewer quote (quote_excerpt) in a text, tolerant to what changes between
 * the text the model saw and the one on screen: case, typographic quotes and dashes,
 * ellipsis, runs of whitespace and Markdown emphasis marks (ADR 0014).
 */

const CHAR_MAP: Readonly<Record<string, string>> = {
  "‘": "'",
  "’": "'",
  "‚": "'",
  "‛": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "«": '"',
  "»": '"',
  "–": "-",
  "—": "-",
  "−": "-",
  "…": "...",
};

/** Characters that carry no text: Markdown emphasis and invisible ones (zero-width space, soft hyphen, BOM). */
const DROPPED = new Set([
  "*",
  "_",
  "`",
  String.fromCharCode(0x200b),
  String.fromCharCode(0xad),
  String.fromCharCode(0xfeff),
]);

export interface Normalized {
  text: string;
  /** For each character of `text`, the index in the source it comes from. */
  map: number[];
}

/** Lowercases, unifies typographic characters and collapses whitespace, keeping the source indices. */
export function normalizeWithMap(src: string): Normalized {
  let text = "";
  const map: number[] = [];
  let pendingSpace = false;
  for (let i = 0; i < src.length; i++) {
    const raw = src[i];
    if (DROPPED.has(raw)) continue;
    if (/\s/u.test(raw)) {
      pendingSpace = text !== "";
      continue;
    }
    if (pendingSpace) {
      text += " ";
      map.push(i);
      pendingSpace = false;
    }
    const out = (CHAR_MAP[raw] ?? raw).toLowerCase();
    for (const c of out) {
      text += c;
      map.push(i);
    }
  }
  return { text, map };
}

/** Shortest quote worth searching: a few characters would match anywhere. */
export const MIN_QUOTE_LENGTH = 4;

/** The quote as it is searched: normalized, without leading or trailing ellipsis. */
export function normalizeQuote(quote: string): string {
  return normalizeWithMap(quote)
    .text.replace(/^(\.{3}|\s)+/u, "")
    .replace(/(\.{3}|\s)+$/u, "");
}

/**
 * First occurrence of the quote in an already normalized text: the [start, end) range in
 * the source of that text, or null.
 */
export function findQuoteIn(hay: Normalized, quote: string): [number, number] | null {
  const q = normalizeQuote(quote);
  if (q.length < MIN_QUOTE_LENGTH) return null;
  const at = hay.text.indexOf(q);
  if (at < 0) return null;
  return [hay.map[at], hay.map[at + q.length - 1] + 1];
}
