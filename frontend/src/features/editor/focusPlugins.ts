/**
 * ProseMirror plugins of the editor for writing without distractions (FR-04.1):
 *  - the block that holds the cursor gets a class, so Focus mode can dim the others with CSS
 *    (one decoration, no per-block work while typing);
 *  - typewriter mode keeps the cursor line about halfway down the scroll container.
 * Neither touches the document: the text of the author is never changed.
 */
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { CURRENT_BLOCK_CLASS } from "./editorTheme";

const currentBlockKey = new PluginKey("soniaeCurrentBlock");

export function createCurrentBlockPlugin(): Plugin {
  return new Plugin({
    key: currentBlockKey,
    props: {
      decorations(state) {
        const { $head } = state.selection;
        if ($head.depth < 1) return null;
        return DecorationSet.create(state.doc, [
          Decoration.node($head.before(1), $head.after(1), { class: CURRENT_BLOCK_CLASS }),
        ]);
      },
    },
  });
}

/** Distance (px) the caret may drift from the middle before the view scrolls: no jitter on every key. */
export const TYPEWRITER_DEAD_ZONE = 6;

/** How much to scroll so the caret sits in the vertical middle of the container (0: close enough). */
export function typewriterDelta(
  caret: { top: number; bottom: number },
  container: { top: number; height: number },
): number {
  const delta = (caret.top + caret.bottom) / 2 - (container.top + container.height / 2);
  return Math.abs(delta) <= TYPEWRITER_DEAD_ZONE ? 0 : delta;
}

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const overflowY = getComputedStyle(p).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return p;
  }
  return null;
}

interface TypewriterOptions {
  /** Read at every update: the preference can change while the editor is open. */
  isEnabled: () => boolean;
  prefersReducedMotion?: () => boolean;
}

export function createTypewriterPlugin(opts: TypewriterOptions): Plugin {
  const reduced =
    opts.prefersReducedMotion ??
    (() =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  return new Plugin({
    view: () => {
      let frame = 0;
      const center = (view: EditorView, smooth: boolean) => {
        frame = 0;
        if (!opts.isEnabled() || !view.hasFocus()) return;
        const container = scrollParent(view.dom as HTMLElement);
        if (!container) return;
        let caret: { top: number; bottom: number };
        try {
          caret = view.coordsAtPos(view.state.selection.head);
        } catch {
          return; // the position is not rendered (yet)
        }
        const delta = typewriterDelta(caret, container.getBoundingClientRect());
        if (delta === 0) return;
        container.scrollTo({
          top: container.scrollTop + delta,
          behavior: smooth && !reduced() ? "smooth" : "auto",
        });
      };
      return {
        update(view, prev) {
          if (!opts.isEnabled()) return;
          if (view.state.doc.eq(prev.doc) && view.state.selection.eq(prev.selection)) return;
          // Typing scrolls at once (a smooth scroll would lag behind the keys); moving the
          // cursor with arrows or the mouse may glide. One measure per frame.
          const typing = !view.state.doc.eq(prev.doc);
          if (frame) cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => center(view, !typing));
        },
        destroy() {
          if (frame) cancelAnimationFrame(frame);
        },
      };
    },
  });
}
