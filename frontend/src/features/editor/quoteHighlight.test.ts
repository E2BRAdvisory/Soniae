import { describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorState } from "@milkdown/kit/prose/state";
import { EditorView } from "@milkdown/kit/prose/view";
import {
  HIGHLIGHT_CLASS,
  applyQuoteHighlight,
  clearQuoteHighlight,
  createQuoteHighlightPlugin,
  findQuoteRanges,
  quoteHighlightKey,
} from "./quoteHighlight";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { content: "inline*", group: "block", toDOM: () => ["p", 0] },
    text: { group: "inline" },
    hard_break: { inline: true, group: "inline", selectable: false, toDOM: () => ["br"] },
  },
  marks: { strong: { toDOM: () => ["strong", 0] } },
});

const p = (...c: ReturnType<typeof schema.text>[]) => schema.node("paragraph", null, c);
const t = (s: string, bold = false) => schema.text(s, bold ? [schema.marks.strong.create()] : []);
const doc = (...ps: ReturnType<typeof p>[]) => schema.node("doc", null, ps);

function mount(d: ReturnType<typeof doc>, onCleared?: () => void) {
  const plugin = createQuoteHighlightPlugin({ onCleared });
  const view = new EditorView(document.createElement("div"), {
    state: EditorState.create({ doc: d, plugins: [plugin] }),
  });
  return view;
}

const decorated = (view: EditorView) =>
  quoteHighlightKey
    .getState(view.state)!
    .deco.find()
    .map((d) => view.state.doc.textBetween(d.from, d.to));

describe("findQuoteRanges", () => {
  it("finds a quote across marks inside a paragraph", () => {
    const d = doc(p(t("Marta aprì la "), t("porta", true), t(" piano.")));
    const [r] = findQuoteRanges(d, ["la porta piano"]);
    expect(d.textBetween(r.from, r.to)).toBe("la porta piano");
  });

  it("is tolerant to case, typographic characters and whitespace", () => {
    const d = doc(p(t("Disse: «non c’è più».")), p(t("Fuori   pioveva.")));
    const ranges = findQuoteRanges(d, ["NON C'È PIÙ", "fuori pioveva"]);
    expect(ranges.map((r) => d.textBetween(r.from, r.to))).toEqual([
      "non c’è più",
      "Fuori   pioveva",
    ]);
  });

  it("takes the first occurrence only and skips quotes that are not there", () => {
    const d = doc(p(t("la notte, la notte")), p(t("altro")));
    const ranges = findQuoteRanges(d, ["la notte", "assente del tutto"]);
    expect(ranges).toHaveLength(1);
    expect(ranges[0].from).toBe(1);
  });

  it("treats a hard break as a space", () => {
    const d = doc(p(t("prima"), schema.node("hard_break"), t("dopo")));
    expect(findQuoteRanges(d, ["prima dopo"])).toHaveLength(1);
  });
});

describe("quote highlight plugin", () => {
  it("decorates the quotes with the highlight class, without touching the text", () => {
    const view = mount(doc(p(t("Marta aprì la porta."))));
    const before = view.state.doc.toString();
    expect(applyQuoteHighlight(view, ["aprì la porta"])).toBe(1);
    expect(decorated(view)).toEqual(["aprì la porta"]);
    expect(view.dom.querySelector("." + HIGHLIGHT_CLASS)?.textContent).toBe("aprì la porta");
    expect(view.state.doc.toString()).toBe(before);
  });

  it("answers 0 and decorates nothing when no quote is found", () => {
    const view = mount(doc(p(t("Marta aprì la porta."))));
    expect(applyQuoteHighlight(view, ["frase inesistente"])).toBe(0);
    expect(decorated(view)).toEqual([]);
  });

  it("goes away when the text changes, and says so", () => {
    const onCleared = vi.fn();
    const view = mount(doc(p(t("Marta aprì la porta."))), onCleared);
    applyQuoteHighlight(view, ["la porta"]);
    expect(onCleared).not.toHaveBeenCalled();
    view.dispatch(view.state.tr.insertText("X", 1));
    expect(decorated(view)).toEqual([]);
    expect(view.dom.querySelector("." + HIGHLIGHT_CLASS)).toBeNull();
    expect(onCleared).toHaveBeenCalledTimes(1);
  });

  it("stays when only the selection moves", () => {
    const view = mount(doc(p(t("Marta aprì la porta."))));
    applyQuoteHighlight(view, ["la porta"]);
    view.dispatch(view.state.tr.setSelection(view.state.selection));
    expect(decorated(view)).toEqual(["la porta"]);
  });

  it("can be cleared explicitly", () => {
    const view = mount(doc(p(t("Marta aprì la porta."))));
    applyQuoteHighlight(view, ["la porta"]);
    clearQuoteHighlight(view);
    expect(decorated(view)).toEqual([]);
  });
});
