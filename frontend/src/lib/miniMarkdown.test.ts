import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "./miniMarkdown";

describe("parseInline", () => {
  it("reads emphasis, strong, code and escapes", () => {
    expect(parseInline("a *b* **c** `d` \\*e")).toEqual([
      { t: "text", v: "a " },
      { t: "em", c: [{ t: "text", v: "b" }] },
      { t: "text", v: " " },
      { t: "strong", c: [{ t: "text", v: "c" }] },
      { t: "text", v: " " },
      { t: "code", v: "d" },
      { t: "text", v: " *e" },
    ]);
  });

  it("does not treat snake_case as emphasis and keeps link text only", () => {
    expect(parseInline("a_b_c [qui](http://x.test)")).toEqual([
      { t: "text", v: "a_b_c " },
      { t: "text", v: "qui" },
    ]);
  });

  it("leaves unmatched markers as text", () => {
    expect(parseInline("2 * 3 e **aperto")).toEqual([{ t: "text", v: "2 * 3 e **aperto" }]);
  });
});

describe("parseBlocks", () => {
  it("splits paragraphs, headings, quotes, lists and rules", () => {
    const blocks = parseBlocks(
      [
        "# Titolo",
        "",
        "riga uno",
        "riga due",
        "",
        "> citato",
        "> ancora",
        "",
        "- a",
        "- b",
        "",
        "1. x",
        "2. y",
        "",
        "---",
      ].join("\n"),
    );
    expect(blocks.map((b) => b.t)).toEqual(["h", "p", "quote", "ul", "ol", "hr"]);
    expect(blocks[1]).toEqual({ t: "p", c: [{ t: "text", v: "riga uno riga due" }] });
    expect(blocks[3]).toMatchObject({ items: [[{ t: "text", v: "a" }], [{ t: "text", v: "b" }]] });
  });

  it("handles CRLF and empty input", () => {
    expect(parseBlocks("")).toEqual([]);
    expect(parseBlocks("a\r\n\r\nb")).toHaveLength(2);
  });
});
