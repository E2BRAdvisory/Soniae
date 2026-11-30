import { describe, expect, it } from "vitest";
import { findQuoteIn, normalizeQuote, normalizeWithMap } from "./quoteSearch";

function find(text: string, quote: string): string | null {
  const r = findQuoteIn(normalizeWithMap(text), quote);
  return r ? text.slice(r[0], r[1]) : null;
}

describe("quoteSearch", () => {
  it("finds an exact quote and returns the source range", () => {
    expect(find("Marta aprì la porta e tacque.", "aprì la porta")).toBe("aprì la porta");
  });

  it("ignores case, runs of whitespace and line breaks", () => {
    expect(find("Aprì   la\nPorta  piano", "APRÌ LA PORTA")).toBe("Aprì   la\nPorta");
  });

  it("unifies typographic quotes, dashes and ellipsis", () => {
    expect(find("Disse: «non c’è più» — poi uscì", "non c'è più\" - poi")).toBe(
      "non c’è più» — poi",
    );
    expect(find("Attese… poi", "attese... poi")).toBe("Attese… poi");
  });

  it("ignores Markdown emphasis marks on either side", () => {
    expect(find("Era *molto* tardi", "era molto tardi")).toBe("Era *molto* tardi");
    expect(find("Era molto tardi", "era **molto** tardi")).toBe("Era molto tardi");
  });

  it("drops a leading or trailing ellipsis of the quote", () => {
    expect(find("La notte era lunga e fredda", "...notte era lunga...")).toBe("notte era lunga");
    expect(normalizeQuote("  … ciao mondo …")).toBe("ciao mondo");
  });

  it("does not search quotes too short to mean anything", () => {
    expect(find("a b c", "b")).toBeNull();
  });

  it("returns null when the quote is not there", () => {
    expect(find("Marta aprì la porta.", "chiuse la finestra")).toBeNull();
  });
});
