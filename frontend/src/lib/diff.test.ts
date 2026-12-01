import { describe, expect, it } from "vitest";
import { countChanges, diffBlocks, diffWords, mergeBlocks, splitParagraphs } from "./diff";

const kinds = (md1: string, md2: string) => diffBlocks(md1, md2).map((b) => b.kind);

describe("splitParagraphs", () => {
  it("splits on blank lines, trims and drops empty blocks", () => {
    expect(splitParagraphs("  Uno.  \n\n\n\nDue\ncontinua.\n \t\nTre.\n\n")).toEqual([
      "Uno.",
      "Due\ncontinua.",
      "Tre.",
    ]);
  });

  it("normalizes CRLF and gives nothing for an empty text", () => {
    expect(splitParagraphs("A\r\n\r\nB")).toEqual(["A", "B"]);
    expect(splitParagraphs("")).toEqual([]);
    expect(splitParagraphs("\n\n  \n")).toEqual([]);
  });
});

describe("diffWords", () => {
  it("splits the Italian elision from the word, so only the word changes", () => {
    const ch = diffWords("Salutò l'amico di città.", "Salutò l'amica di città.");
    const removed = ch.filter((c) => c.removed).map((c) => c.value);
    const added = ch.filter((c) => c.added).map((c) => c.value);
    expect(removed).toEqual(["amico"]);
    expect(added).toEqual(["amica"]);
    // The elision and the rest of the sentence are common text.
    expect(
      ch
        .filter((c) => !c.added && !c.removed)
        .map((c) => c.value)
        .join(""),
    ).toContain("l'");
  });

  it("reconstructs both sides from the changes", () => {
    const base = "Il cane corre veloce.";
    const other = "Il gatto corre molto veloce.";
    const ch = diffWords(base, other);
    expect(
      ch
        .filter((c) => !c.added)
        .map((c) => c.value)
        .join(""),
    ).toBe(base);
    expect(
      ch
        .filter((c) => !c.removed)
        .map((c) => c.value)
        .join(""),
    ).toBe(other);
  });
});

describe("diffBlocks", () => {
  it("marks identical texts as equal only", () => {
    const md = "Uno.\n\nDue.\n\nTre.";
    expect(kinds(md, md)).toEqual(["equal", "equal", "equal"]);
    expect(countChanges(diffBlocks(md, md))).toBe(0);
  });

  it("pairs a removed and an adjacent added paragraph as changed, with words", () => {
    const blocks = diffBlocks("Uno.\n\nL'amico parte.\n\nTre.", "Uno.\n\nL'amica parte.\n\nTre.");
    expect(blocks.map((b) => b.kind)).toEqual(["equal", "changed", "equal"]);
    expect(blocks[1].base).toBe("L'amico parte.");
    expect(blocks[1].other).toBe("L'amica parte.");
    expect(blocks[1].words?.filter((w) => w.added).map((w) => w.value)).toEqual(["amica"]);
    expect(blocks[1].words?.filter((w) => w.removed).map((w) => w.value)).toEqual(["amico"]);
    expect(blocks[0].words).toBeUndefined();
  });

  it("detects added and removed paragraphs", () => {
    expect(kinds("A.\n\nB.", "A.\n\nNuova.\n\nB.")).toEqual(["equal", "added", "equal"]);
    expect(kinds("A.\n\nVecchia.\n\nB.", "A.\n\nB.")).toEqual(["equal", "removed", "equal"]);
    expect(kinds("", "Solo AI.")).toEqual(["added"]);
    expect(kinds("Solo mio.", "")).toEqual(["removed"]);
  });

  it("keeps the surplus of an uneven replacement as added or removed", () => {
    expect(kinds("A.\n\nX.", "A.\n\nY.\n\nZ.")).toEqual(["equal", "changed", "added"]);
    expect(kinds("A.\n\nX.\n\nW.", "A.\n\nY.")).toEqual(["equal", "changed", "removed"]);
  });

  it("shows a moved paragraph as removed and added", () => {
    const blocks = diffBlocks("A.\n\nB.\n\nC.", "B.\n\nC.\n\nA.");
    expect(blocks.map((b) => b.kind)).toEqual(["removed", "equal", "equal", "added"]);
  });

  it("handles accents and apostrophes in whole-block comparison", () => {
    const blocks = diffBlocks("«Perché?» disse l'amico.", "«Perché?» disse l'amico.");
    expect(blocks).toEqual([
      { kind: "equal", base: "«Perché?» disse l'amico.", other: "«Perché?» disse l'amico." },
    ]);
  });
});

describe("mergeBlocks", () => {
  const base = "Uno.\n\nVecchio due.\n\nSolo mio.\n\nTre.";
  const other = "Uno.\n\nNuovo due.\n\nTre.\n\nSolo AI.";
  const blocks = diffBlocks(base, other);

  it("has the expected shape", () => {
    expect(blocks.map((b) => b.kind)).toEqual(["equal", "changed", "removed", "equal", "added"]);
  });

  it("accept all gives the other text", () => {
    expect(mergeBlocks(blocks)).toBe(other);
    expect(mergeBlocks(blocks, { 1: true, 2: true, 4: true })).toBe(other);
  });

  it("reject all gives the base text", () => {
    expect(mergeBlocks(blocks, { 1: false, 2: false, 4: false })).toBe(base);
    expect(mergeBlocks(blocks, {}, false)).toBe(base);
  });

  it("merges a partial selection", () => {
    // Take the rewrite of «due», keep «Solo mio», drop the added paragraph.
    expect(mergeBlocks(blocks, { 1: true, 2: false, 4: false })).toBe(
      "Uno.\n\nNuovo due.\n\nSolo mio.\n\nTre.",
    );
    // Accept the removal, reject the rewrite.
    expect(mergeBlocks(blocks, { 1: false, 2: true, 4: true })).toBe(
      "Uno.\n\nVecchio due.\n\nTre.\n\nSolo AI.",
    );
  });

  it("ignores decisions on equal blocks", () => {
    expect(mergeBlocks(blocks, { 0: false, 3: false })).toBe(other);
  });

  it("an empty merge is an empty string", () => {
    expect(mergeBlocks(diffBlocks("A.", ""), { 0: true })).toBe("");
  });
});
