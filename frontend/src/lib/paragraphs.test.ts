import { describe, expect, it } from "vitest";
import { splitSingleNewlines } from "./paragraphs";

describe("splitSingleNewlines", () => {
  it("turns single newlines between prose lines into blank lines", () => {
    expect(splitSingleNewlines("Prima riga.\nSeconda riga.\nTerza.")).toBe(
      "Prima riga.\n\nSeconda riga.\n\nTerza.",
    );
  });

  it("leaves a text that already has a blank line alone", () => {
    const md = "Uno.\nDue.\n\nTre.";
    expect(splitSingleNewlines(md)).toBe(md);
  });

  it("does not touch lists, quotes, headings, rules, tables and code", () => {
    const md = [
      "# Titolo",
      "- a",
      "- b",
      "> citato",
      "> ancora",
      "1. x",
      "2. y",
      "---",
      "| a | b |",
      "| - | - |",
      "```",
      "riga di codice",
      "altra riga",
      "```",
    ].join("\n");
    expect(splitSingleNewlines(md)).toBe(md);
  });

  it("separates prose around other blocks without adding blank lines to them", () => {
    expect(splitSingleNewlines("# T\nUno.\nDue.\n- a\n- b\nTre.")).toBe(
      "# T\nUno.\n\nDue.\n- a\n- b\nTre.",
    );
  });

  it("is idempotent and keeps a single paragraph or empty text", () => {
    const once = splitSingleNewlines("A.\nB.");
    expect(splitSingleNewlines(once)).toBe(once);
    expect(splitSingleNewlines("Solo una riga.")).toBe("Solo una riga.");
    expect(splitSingleNewlines("")).toBe("");
  });

  it("handles CRLF", () => {
    expect(splitSingleNewlines("A.\r\nB.")).toBe("A.\n\nB.");
  });
});
