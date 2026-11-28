/** Text statistics of the editor footer. The word rule mirrors the backend. */

// Inline links and images count by their text: [text](url) and ![alt](url).
const MD_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;
const WORD_CHAR = /[\p{L}\p{Nd}\p{M}]/u;

/** Reading speed used for the estimate (words per minute). */
export const WORDS_PER_MINUTE = 230;

/**
 * Counts the words of a Markdown text exactly like domain.CountWords in Go:
 * a word is a maximal run of Unicode letters, digits and combining marks, so
 * apostrophes and hyphens separate words ("l'alba" is 2) and Markdown
 * punctuation never counts.
 */
export function countWords(md: string): number {
  const text = md.replace(MD_LINK, "$1");
  let n = 0;
  let inWord = false;
  for (const ch of text) {
    const isWord = WORD_CHAR.test(ch);
    if (isWord && !inWord) n++;
    inWord = isWord;
  }
  return n;
}

/** Characters including spaces, counted as code points (not UTF-16 units). */
export function countChars(text: string): number {
  let n = 0;
  for (const ch of text) {
    void ch;
    n++;
  }
  return n;
}

/** Estimated reading time in whole minutes (0 for an empty text, at least 1 otherwise). */
export function readingMinutes(words: number): number {
  if (words <= 0) return 0;
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}

export interface TextStats {
  words: number;
  chars: number;
  minutes: number;
}

export function computeStats(md: string): TextStats {
  const words = countWords(md);
  return { words, chars: countChars(md), minutes: readingMinutes(words) };
}
