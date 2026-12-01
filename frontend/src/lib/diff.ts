/**
 * Block diff of two Markdown texts (FR-04, ADR 0007). A block is a paragraph
 * (text between blank lines); the blocks of the two sides are aligned with an
 * array diff, and a block that changed gets a word-level detail. The author
 * accepts or rejects whole blocks, and mergeBlocks builds the resulting text.
 *
 * Both sides must be canonicalized by the caller (lib/canonicalize, async)
 * before they get here, so a different serialization is never shown as an edit.
 */
import { diffArrays, diffWordsWithSpace, type ChangeObject } from "diff";

/** A word-level fragment: `added` (only in the other text), `removed` (only in the base) or common. */
export type Change = ChangeObject<string>;

export type BlockKind = "equal" | "changed" | "added" | "removed";

export interface DiffBlock {
  kind: BlockKind;
  /** The paragraph of the base text (absent for `added`). */
  base?: string;
  /** The paragraph of the other text (absent for `removed`). */
  other?: string;
  /** Word-level detail of a `changed` block. */
  words?: Change[];
}

/** Per block index: true takes the other side, false keeps the base. Missing: the default. */
export type Decisions = Readonly<Record<number, boolean | undefined>>;

/** Paragraphs of a Markdown text: blocks separated by blank lines, trimmed, none empty. */
export function splitParagraphs(md: string): string[] {
  return md
    .replace(/\r\n?/g, "\n")
    .split(/\n[ \t]*\n/)
    .map((p) => p.trim())
    .filter((p) => p !== "");
}

/** Word segmenter for Italian text (apostrophes stay inside the word); null when unavailable. */
let segmenter: Intl.Segmenter | null | undefined;
function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    try {
      segmenter =
        typeof Intl !== "undefined" && "Segmenter" in Intl
          ? new Intl.Segmenter("it", { granularity: "word" })
          : null;
    } catch {
      segmenter = null;
    }
  }
  return segmenter;
}

/** Word-level changes from `base` to `other`. */
export function diffWords(base: string, other: string): Change[] {
  const seg = wordSegmenter();
  return diffWordsWithSpace(base, other, seg ? { intlSegmenter: seg } : undefined);
}

/**
 * Aligns the paragraphs of the two texts. Adjacent removed and added paragraphs
 * are paired up as `changed` (in order); the surplus stays removed or added.
 * A paragraph that moved appears as removed in one place and added in the other.
 */
export function diffBlocks(baseMd: string, otherMd: string): DiffBlock[] {
  const parts = diffArrays(splitParagraphs(baseMd), splitParagraphs(otherMd));
  const blocks: DiffBlock[] = [];
  let removed: string[] = [];
  let added: string[] = [];

  const flush = () => {
    const pairs = Math.min(removed.length, added.length);
    for (let i = 0; i < pairs; i++) {
      blocks.push({
        kind: "changed",
        base: removed[i],
        other: added[i],
        words: diffWords(removed[i], added[i]),
      });
    }
    for (const base of removed.slice(pairs)) blocks.push({ kind: "removed", base });
    for (const other of added.slice(pairs)) blocks.push({ kind: "added", other });
    removed = [];
    added = [];
  };

  for (const part of parts) {
    if (part.removed) removed.push(...part.value);
    else if (part.added) added.push(...part.value);
    else {
      flush();
      for (const p of part.value) blocks.push({ kind: "equal", base: p, other: p });
    }
  }
  flush();
  return blocks;
}

/** Number of blocks the author has to decide on. */
export function countChanges(blocks: readonly DiffBlock[]): number {
  return blocks.reduce((n, b) => (b.kind === "equal" ? n : n + 1), 0);
}

/**
 * The text that results from the decisions: an accepted block takes the other
 * side, a rejected one the base side (nothing, when that side lacks the block);
 * equal blocks are kept. `acceptByDefault` applies to blocks without a decision.
 */
export function mergeBlocks(
  blocks: readonly DiffBlock[],
  decisions: Decisions = {},
  acceptByDefault = true,
): string {
  const out: string[] = [];
  blocks.forEach((b, i) => {
    const accept = decisions[i] ?? acceptByDefault;
    const text = b.kind === "equal" || accept ? b.other : b.base;
    if (text !== undefined) out.push(text);
  });
  return out.join("\n\n");
}
