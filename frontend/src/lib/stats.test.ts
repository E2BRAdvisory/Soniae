import { describe, expect, it } from "vitest";
import { computeStats, countChars, countWords, readingMinutes } from "./stats";

describe("countWords (mirrors domain.CountWords)", () => {
  it.each([
    ["", 0],
    ["   \n\n ", 0],
    ["Ciao mondo", 2],
    ["l'alba", 2],
    ["dell'altra riva", 3],
    ["well-known", 2],
    ["L’alba d’autunno", 4],
    ["# Titolo\n\n**forte** e _corsivo_ — pausa", 5],
    ["> citazione\n\n- uno\n- due", 3],
    ["[il testo](https://example.com/x_y) resta", 3],
    ["![didascalia](img.png) fine", 2],
    ["Perché è già così", 4],
    ["Capitolo 12", 2],
    ["e" + String.fromCodePoint(0x301) + "cole", 1],
  ])("%j -> %i", (md, want) => {
    expect(countWords(md)).toBe(want);
  });
});

describe("countChars", () => {
  it("counts spaces and newlines, by code point", () => {
    expect(countChars("a b\nc")).toBe(5);
    expect(countChars("")).toBe(0);
    expect(countChars("a😀b")).toBe(3);
  });
});

describe("readingMinutes", () => {
  it("rounds at 230 words per minute", () => {
    expect(readingMinutes(0)).toBe(0);
    expect(readingMinutes(1)).toBe(1);
    expect(readingMinutes(230)).toBe(1);
    expect(readingMinutes(345)).toBe(2);
    expect(readingMinutes(2300)).toBe(10);
  });
});

describe("computeStats", () => {
  it("combines the three figures", () => {
    expect(computeStats("Ciao mondo")).toEqual({ words: 2, chars: 10, minutes: 1 });
  });
});
