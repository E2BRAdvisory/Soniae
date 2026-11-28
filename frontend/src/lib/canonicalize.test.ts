import { describe, expect, it } from "vitest";
import { canonicalize } from "./canonicalize";

describe("canonicalize", () => {
  it("strips trailing spaces and collapses multiple blank lines", async () => {
    expect(await canonicalize("Ciao   \n\n\n\nmondo   ")).toBe("Ciao\n\nmondo\n");
  });

  it("keeps the emphasis marker the author used", async () => {
    // Milkdown stores the marker in the node: * and _ are NOT unified. Two
    // texts that differ only by marker stay different after canonicalize.
    expect(await canonicalize("*uno* e _due_ e **tre** __quattro__")).toBe(
      "*uno* e _due_ e **tre** __quattro__\n",
    );
  });

  it("leaves typographic and straight apostrophes untouched", async () => {
    expect(await canonicalize("L’alba d’autunno, l'altra «sera»")).toBe(
      "L’alba d’autunno, l'altra «sera»\n",
    );
  });

  it("normalizes headings, quotes and lists", async () => {
    expect(await canonicalize("# Titolo\n\n> citazione\n\n- a\n- b\n\n1. x\n2. y")).toBe(
      "# Titolo\n\n> citazione\n\n* a\n* b\n\n1. x\n2. y\n",
    );
  });

  it("returns an empty string for empty or blank input", async () => {
    expect(await canonicalize("")).toBe("");
    expect(await canonicalize("   \n\n")).toBe("");
  });

  it("is idempotent", async () => {
    const once = await canonicalize("Uno  \n\n\nDue *tre*\n\n- x\n- y   ");
    expect(await canonicalize(once)).toBe(once);
  });

  it("can be called concurrently", async () => {
    const out = await Promise.all([canonicalize("a  "), canonicalize("b  "), canonicalize("c  ")]);
    expect(out).toEqual(["a\n", "b\n", "c\n"]);
  });
});
