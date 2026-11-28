/**
 * Markdown canonicalization (ADR 0003). The text is parsed and serialized
 * with the same Milkdown presets the editor uses (CommonMark + GFM), so the
 * result is exactly what the editor would write back. Use it wherever two
 * texts are compared or saved (editor baseline, AI text, diff sides).
 *
 * The headless editor is created once, on first use, and detached from the
 * page. Importing this module pulls Milkdown in: import it lazily from code
 * that runs at startup.
 */
import { Editor, parserCtx, rootCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";

let editorPromise: Promise<Editor> | null = null;

function getEditor(): Promise<Editor> {
  if (!editorPromise) {
    const promise = Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, document.createElement("div"));
      })
      .use(commonmark)
      .use(gfm)
      .create();
    // A failed creation must not poison later calls.
    promise.catch(() => {
      if (editorPromise === promise) editorPromise = null;
    });
    editorPromise = promise;
  }
  return editorPromise;
}

/** Returns md normalized by the Milkdown parser/serializer pair. */
export async function canonicalize(md: string): Promise<string> {
  const editor = await getEditor();
  return editor.action((ctx) => {
    const parse = ctx.get(parserCtx);
    const serialize = ctx.get(serializerCtx);
    return serialize(parse(md));
  });
}
