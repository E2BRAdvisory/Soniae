import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection } from "@milkdown/kit/prose/state";
import type { DecorationSet, EditorView } from "@milkdown/kit/prose/view";
import { CURRENT_BLOCK_CLASS } from "./editorTheme";
import {
  TYPEWRITER_DEAD_ZONE,
  createCurrentBlockPlugin,
  createTypewriterPlugin,
  typewriterDelta,
} from "./focusPlugins";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    quote: { group: "block", content: "paragraph+" },
    text: { group: "inline" },
  },
});

function stateWithCursorIn(text: string): EditorState {
  const doc = schema.node("doc", null, [
    schema.node("paragraph", null, [schema.text("primo paragrafo")]),
    schema.node("paragraph", null, [schema.text("secondo paragrafo")]),
    schema.node("quote", null, [schema.node("paragraph", null, [schema.text("citazione")])]),
  ]);
  const state = EditorState.create({ doc, plugins: [createCurrentBlockPlugin()] });
  let pos = -1;
  doc.descendants((node, p) => {
    if (node.isText && node.text?.includes(text)) pos = p + 1;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(doc, pos)));
}

function currentBlocks(state: EditorState): { from: number; to: number; class: string }[] {
  const plugin = state.plugins[0];
  const set = plugin.props.decorations?.call(plugin, state) as DecorationSet;
  return set.find().map((d) => ({
    from: d.from,
    to: d.to,
    class: (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class,
  }));
}

describe("current block plugin", () => {
  it("marks only the top-level block that holds the cursor", () => {
    const first = currentBlocks(stateWithCursorIn("primo"));
    expect(first).toEqual([{ from: 0, to: 17, class: CURRENT_BLOCK_CLASS }]);
    const second = currentBlocks(stateWithCursorIn("secondo"));
    expect(second).toEqual([{ from: 17, to: 36, class: CURRENT_BLOCK_CLASS }]);
  });

  it("marks the whole quote when the cursor is in a paragraph inside it", () => {
    const [deco] = currentBlocks(stateWithCursorIn("citazione"));
    expect(deco.class).toBe(CURRENT_BLOCK_CLASS);
    expect(deco.to - deco.from).toBe(1 + 1 + "citazione".length + 1 + 1);
  });
});

describe("typewriterDelta", () => {
  const box = { top: 100, height: 400 }; // middle at 300
  it("is the distance from the middle of the container to the middle of the caret line", () => {
    expect(typewriterDelta({ top: 400, bottom: 424 }, box)).toBe(112);
    expect(typewriterDelta({ top: 120, bottom: 144 }, box)).toBe(-168);
  });
  it("stays still inside the dead zone", () => {
    expect(
      typewriterDelta({ top: 288 + TYPEWRITER_DEAD_ZONE, bottom: 312 + TYPEWRITER_DEAD_ZONE }, box),
    ).toBe(0);
    expect(typewriterDelta({ top: 288, bottom: 312 }, box)).toBe(0);
  });
});

describe("typewriter plugin", () => {
  let enabled: boolean;
  let reduced: boolean;
  let container: HTMLDivElement;
  let scrollTo: ReturnType<typeof vi.fn>;
  let hasFocus: boolean;
  let docChanged: boolean;
  let editorEl: HTMLElement;

  beforeEach(() => {
    enabled = true;
    reduced = false;
    hasFocus = true;
    docChanged = true;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    container = document.createElement("div");
    container.style.overflowY = "auto";
    container.getBoundingClientRect = () => ({ top: 0, height: 400 }) as DOMRect;
    scrollTo = vi.fn();
    container.scrollTo = scrollTo as unknown as typeof container.scrollTo;
    Object.defineProperty(container, "scrollTop", { value: 50, configurable: true });
    const editor = document.createElement("div");
    editorEl = editor;
    container.append(editor);
    document.body.append(container);
  });
  afterEach(() => {
    container.remove();
    vi.unstubAllGlobals();
  });

  function run() {
    const plugin = createTypewriterPlugin({
      isEnabled: () => enabled,
      prefersReducedMotion: () => reduced,
    });
    const view = (
      plugin.spec.view as unknown as (v: EditorView) => {
        update: (v: EditorView, prev: EditorState) => void;
        destroy: () => void;
      }
    )({} as EditorView);
    const state = (changed: boolean, head: number) =>
      ({
        doc: { eq: () => !changed },
        selection: { head, eq: (o: { head: number }) => o.head === head && !changed },
      }) as unknown as EditorState;
    const fake = {
      dom: editorEl,
      hasFocus: () => hasFocus,
      coordsAtPos: () => ({ top: 300, bottom: 324 }),
      state: state(docChanged, 5),
    } as unknown as EditorView;
    view.update(fake, state(false, 4));
    return view;
  }

  it("scrolls the container so the caret line sits halfway, at once while typing", () => {
    run();
    // caret middle 312, container middle 200 -> +112 on top of scrollTop 50
    expect(scrollTo).toHaveBeenCalledWith({ top: 162, behavior: "auto" });
  });

  it("glides when only the selection moved, unless the user prefers reduced motion", () => {
    docChanged = false;
    run();
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 162, behavior: "smooth" });
    reduced = true;
    run();
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 162, behavior: "auto" });
  });

  it("does nothing when the preference is off, the editor has no focus or nothing changed", () => {
    enabled = false;
    run();
    enabled = true;
    hasFocus = false;
    run();
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
