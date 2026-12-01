/** Helpers for the full-text search results (ProjectService.Search, FR-01.4). */

export interface SnippetPart {
  text: string;
  /** A matched term: the backend wraps them in « and ». */
  match: boolean;
}

/** Splits a snippet into plain text and matched terms (the « » marks are dropped). */
export function snippetParts(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  const re = /«([^»]*)»/g;
  let last = 0;
  for (let m = re.exec(snippet); m; m = re.exec(snippet)) {
    if (m.index > last) parts.push({ text: snippet.slice(last, m.index), match: false });
    if (m[1] !== "") parts.push({ text: m[1], match: true });
    last = m.index + m[0].length;
  }
  if (last < snippet.length) parts.push({ text: snippet.slice(last), match: false });
  return parts;
}

/** The first matched term of a snippet, or null. */
export function firstMatch(snippet: string): string | null {
  return snippetParts(snippet).find((p) => p.match)?.text ?? null;
}
