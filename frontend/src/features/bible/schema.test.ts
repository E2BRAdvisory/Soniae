import { describe, expect, it } from "vitest";
import { BibleCategory } from "../../lib/backend";
import { parseDetails, serializeDetails, validateEntry } from "./schema";

const CHARACTER = BibleCategory.BibleCharacter;

describe("details schema", () => {
  it("round-trips unknown keys, wrong-typed known keys and unknown relation keys", () => {
    const raw = {
      narrativeRole: "protagonista",
      goals: 42, // known key, unexpected type: kept as it was
      mood: { a: [1, 2] }, // unknown key
      relations: [{ targetId: "c2", kind: "family", note: "sorella", since: 1990 }],
    };
    const form = parseDetails(CHARACTER, raw);
    expect(form.fields.narrativeRole).toBe("protagonista");
    expect(form.fields.goals).toBe("");
    expect(form.relations).toHaveLength(1);
    expect(serializeDetails(CHARACTER, form)).toEqual(raw);
  });

  it("drops a known key emptied by the author and writes edited ones", () => {
    const form = parseDetails(CHARACTER, { psychology: "ansiosa", extra: true });
    form.fields.psychology = "  ";
    form.fields.arc = "da sola a leader";
    expect(serializeDetails(CHARACTER, form)).toEqual({ extra: true, arc: "da sola a leader" });
  });

  it("reads anything that is not an object as empty details", () => {
    for (const raw of [null, undefined, "x", [1], 3]) {
      const form = parseDetails(BibleCategory.BibleLocation, raw);
      expect(serializeDetails(BibleCategory.BibleLocation, form)).toEqual({});
    }
  });

  it("keeps a relations value that is not an array", () => {
    const form = parseDetails(CHARACTER, { relations: "boh" });
    expect(form.relations).toEqual([]);
    expect(serializeDetails(CHARACTER, form)).toEqual({ relations: "boh" });
  });

  it("only characters have relations", () => {
    const form = parseDetails(BibleCategory.BibleLore, { relations: [{ targetId: "x" }] });
    expect(form.relations).toEqual([]);
    expect(serializeDetails(BibleCategory.BibleLore, form)).toEqual({
      relations: [{ targetId: "x" }],
    });
  });

  it("validates the name, the relation target and self relations", () => {
    const form = parseDetails(CHARACTER, {
      relations: [{ targetId: "", kind: "love" }, { targetId: "me" }],
    });
    expect(validateEntry("  ", CHARACTER, form, "me")).toEqual([
      "Il nome è obbligatorio.",
      "Relazione 1: scegli il personaggio collegato.",
      "Relazione 2: un personaggio non può essere in relazione con sé stesso.",
    ]);
    expect(validateEntry("Anna", CHARACTER, parseDetails(CHARACTER, {}), "")).toEqual([]);
  });
});
