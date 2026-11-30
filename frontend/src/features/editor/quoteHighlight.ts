/**
 * Yellow highlight of the Reviewer quotes in the editor (FR-03, ADR 0014): a ProseMirror
 * decoration, so the text of the author is never touched. It is read-only by nature and
 * it disappears as soon as the document changes.
 */
import type { Node as PmNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { findQuoteIn, normalizeWithMap } from "../../lib/quoteSearch";

export const HIGHLIGHT_CLASS = "soniae-quote-highlight";

export interface QuoteRange {
  from: number;
  to: number;
}

/**
 * Where each quote appears (first occurrence, in a single textblock). A quote that
 * crosses paragraphs is not found: the Reviewer quotes passages of a paragraph.
 */
export function findQuoteRanges(doc: PmNode, quotes: string[]): QuoteRange[] {
  const pending = new Set(quotes);
  const found: QuoteRange[] = [];
  doc.descendants((node, pos) => {
    if (pending.size === 0) return false;
    if (!node.isTextblock) return true;
    let src = "";
    const posOf: number[] = [];
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) {
        const t = child.text ?? "";
        for (let i = 0; i < t.length; i++) {
          src += t[i];
          posOf.push(start + i);
        }
      } else {
        // A line break or an inline atom: it separates words.
        src += " ";
        posOf.push(start);
      }
    });
    const hay = normalizeWithMap(src);
    for (const q of [...pending]) {
      const r = findQuoteIn(hay, q);
      if (!r) continue;
      pending.delete(q);
      found.push({ from: posOf[r[0]], to: posOf[r[1] - 1] + 1 });
    }
    return false;
  });
  return found.sort((a, b) => a.from - b.from);
}

interface HighlightState {
  deco: DecorationSet;
  active: boolean;
}

const EMPTY: HighlightState = { deco: DecorationSet.empty, active: false };

export const quoteHighlightKey = new PluginKey<HighlightState>("soniae-quote-highlight");

export function createQuoteHighlightPlugin(opts: { onCleared?: () => void } = {}): Plugin {
  return new Plugin<HighlightState>({
    key: quoteHighlightKey,
    state: {
      init: () => EMPTY,
      apply(tr, value, _old, next) {
        const meta = tr.getMeta(quoteHighlightKey) as string[] | null | undefined;
        if (meta !== undefined) {
          if (!meta || meta.length === 0) return EMPTY;
          const ranges = findQuoteRanges(next.doc, meta);
          if (ranges.length === 0) return EMPTY;
          return {
            active: true,
            deco: DecorationSet.create(
              next.doc,
              ranges.map((r) => Decoration.inline(r.from, r.to, { class: HIGHLIGHT_CLASS })),
            ),
          };
        }
        // The text changed: what the Reviewer quoted may not be there any more.
        return tr.docChanged && value.active ? EMPTY : value;
      },
    },
    props: { decorations: (state) => quoteHighlightKey.getState(state)?.deco },
    view: () => ({
      update(view, prev) {
        const was = quoteHighlightKey.getState(prev)?.active;
        const now = quoteHighlightKey.getState(view.state)?.active;
        if (was && !now) opts.onCleared?.();
      },
    }),
  });
}

/** Highlights the quotes; returns how many were found. Scrolls to the first one. */
export function applyQuoteHighlight(view: EditorView, quotes: string[]): number {
  const ranges = findQuoteRanges(view.state.doc, quotes);
  view.dispatch(view.state.tr.setMeta(quoteHighlightKey, quotes));
  if (ranges.length > 0) {
    try {
      const { node } = view.domAtPos(ranges[0].from);
      const el = node instanceof Element ? node : node.parentElement;
      el?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    } catch {
      // Not laid out (hidden panel): the highlight is there anyway.
    }
  }
  return ranges.length;
}

export function clearQuoteHighlight(view: EditorView): void {
  view.dispatch(view.state.tr.setMeta(quoteHighlightKey, null));
}
