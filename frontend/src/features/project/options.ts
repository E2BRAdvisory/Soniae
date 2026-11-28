/** Choices of the project form. The stored value is the Italian label (or the free text for "Altro"). */

export const POV_OPTIONS = [
  "Prima persona",
  "Terza persona limitata",
  "Terza persona onnisciente",
  "Seconda persona",
] as const;

export const TENSE_OPTIONS = [
  "Presente",
  "Passato remoto",
  "Passato prossimo",
  "Imperfetto",
] as const;

/** Select value that means «free text». */
export const OTHER = "__other";

export interface Choice {
  /** "" (not set), one of the options, or OTHER. */
  choice: string;
  /** Free text, used when choice is OTHER. */
  custom: string;
}

/** Splits a stored value into the select choice and the free text. */
export function toChoice(value: string, options: readonly string[]): Choice {
  if (value === "") return { choice: "", custom: "" };
  if (options.includes(value)) return { choice: value, custom: "" };
  return { choice: OTHER, custom: value };
}

/** The value to store: the option, the trimmed free text, or "". */
export function fromChoice(c: Choice): string {
  if (c.choice === OTHER) return c.custom.trim();
  return c.choice;
}
