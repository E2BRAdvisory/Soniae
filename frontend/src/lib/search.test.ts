import { describe, expect, it } from "vitest";
import { firstMatch, snippetParts } from "./search";

describe("snippetParts", () => {
  it("marks the terms between « and » and drops the marks", () => {
    expect(snippetParts("…incontrò l'«amico» di «Anna» al porto…")).toEqual([
      { text: "…incontrò l'", match: false },
      { text: "amico", match: true },
      { text: " di ", match: false },
      { text: "Anna", match: true },
      { text: " al porto…", match: false },
    ]);
  });

  it("handles plain text, empty marks and an open mark", () => {
    expect(snippetParts("niente")).toEqual([{ text: "niente", match: false }]);
    expect(snippetParts("a «» b")).toEqual([
      { text: "a ", match: false },
      { text: " b", match: false },
    ]);
    expect(snippetParts("a «b")).toEqual([{ text: "a «b", match: false }]);
    expect(snippetParts("")).toEqual([]);
  });
});

describe("firstMatch", () => {
  it("returns the first term or null", () => {
    expect(firstMatch("x «perché» y «Anna»")).toBe("perché");
    expect(firstMatch("senza")).toBeNull();
  });
});
