/**
 * Structured details of a Story Bible entry (FR-01.2, ADR 0005).
 *
 * The backend stores `details` as an opaque JSON object. This module gives it
 * a shape per category: keys are English camelCase, labels are Italian.
 * Keys the schema does not know (written by a newer version, by hand or by
 * another tool) are kept apart in `extra` and written back unchanged, so a
 * save never drops data it did not understand.
 */
import { BibleCategory } from "../../lib/backend";

export type EntryCategory = Exclude<BibleCategory, BibleCategory.$zero>;

export const CATEGORIES: readonly EntryCategory[] = [
  BibleCategory.BibleCharacter,
  BibleCategory.BibleLocation,
  BibleCategory.BibleLore,
  BibleCategory.BibleTimeline,
];

/** Plural label of the category (list sections). */
export const CATEGORY_LABEL: Record<EntryCategory, string> = {
  [BibleCategory.BibleCharacter]: "Personaggi",
  [BibleCategory.BibleLocation]: "Luoghi",
  [BibleCategory.BibleLore]: "Lore e regole del mondo",
  [BibleCategory.BibleTimeline]: "Cronologia",
};

/** Singular label of the category (buttons, dialogs). */
export const CATEGORY_SINGULAR: Record<EntryCategory, string> = {
  [BibleCategory.BibleCharacter]: "personaggio",
  [BibleCategory.BibleLocation]: "luogo",
  [BibleCategory.BibleLore]: "voce di lore",
  [BibleCategory.BibleTimeline]: "evento di cronologia",
};

/** Kinds of relation between two characters. Other values are shown as they are. */
export const RELATION_KINDS = [
  { value: "family", label: "Famiglia" },
  { value: "friendship", label: "Amicizia" },
  { value: "rivalry", label: "Rivalità" },
  { value: "love", label: "Amore" },
  { value: "alliance", label: "Alleanza" },
  { value: "other", label: "Altro" },
] as const;

export function relationKindLabel(kind: string): string {
  return RELATION_KINDS.find((k) => k.value === kind)?.label ?? (kind || "Non specificato");
}

export interface Relation {
  targetId: string;
  kind: string;
  note: string;
  /** Unknown keys of this relation, preserved. */
  extra: Record<string, unknown>;
}

/** A text field of the schema: key, Italian label and whether it is multi-line. */
export interface FieldDef {
  key: string;
  label: string;
  multiline?: boolean;
}

/** Plain text fields per category (character relations are handled separately). */
export const FIELDS: Record<EntryCategory, readonly FieldDef[]> = {
  [BibleCategory.BibleCharacter]: [
    { key: "narrativeRole", label: "Ruolo narrativo" },
    { key: "psychology", label: "Psicologia", multiline: true },
    { key: "physicalTraits", label: "Tratti fisici", multiline: true },
    { key: "goals", label: "Obiettivi", multiline: true },
    { key: "arc", label: "Arco narrativo", multiline: true },
    { key: "speechConstraints", label: "Vincoli di parlato", multiline: true },
  ],
  [BibleCategory.BibleLocation]: [
    { key: "description", label: "Descrizione", multiline: true },
    { key: "atmosphere", label: "Atmosfera", multiline: true },
    { key: "rules", label: "Regole del luogo", multiline: true },
  ],
  [BibleCategory.BibleLore]: [
    { key: "rules", label: "Regole", multiline: true },
    { key: "notes", label: "Note", multiline: true },
  ],
  [BibleCategory.BibleTimeline]: [
    { key: "when", label: "Quando" },
    { key: "events", label: "Eventi", multiline: true },
    { key: "order", label: "Ordine" },
  ],
};

/** The details of an entry as the form edits them. */
export interface DetailsForm {
  /** Values of the known text fields, by key (empty string when absent). */
  fields: Record<string, string>;
  /** Character only. */
  relations: Relation[];
  /** Keys unknown to the schema (or known keys holding an unexpected type), preserved. */
  extra: Record<string, unknown>;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasRelations(category: EntryCategory): boolean {
  return category === BibleCategory.BibleCharacter;
}

function parseRelation(raw: unknown): Relation {
  if (!isObject(raw)) return { targetId: "", kind: "", note: "", extra: {} };
  const { targetId, kind, note, ...rest } = raw;
  const extra: Record<string, unknown> = { ...rest };
  // A known key of the wrong type is kept as it was.
  if (targetId !== undefined && typeof targetId !== "string") extra.targetId = targetId;
  if (kind !== undefined && typeof kind !== "string") extra.kind = kind;
  if (note !== undefined && typeof note !== "string") extra.note = note;
  return {
    targetId: typeof targetId === "string" ? targetId : "",
    kind: typeof kind === "string" ? kind : "",
    note: typeof note === "string" ? note : "",
    extra,
  };
}

/** Reads the details of an entry (any JSON value) into the form model. */
export function parseDetails(category: EntryCategory, raw: unknown): DetailsForm {
  const source = isObject(raw) ? raw : {};
  const fields: Record<string, string> = {};
  const extra: Record<string, unknown> = {};
  const known = new Set(FIELDS[category].map((f) => f.key));
  if (hasRelations(category)) known.add("relations");
  for (const [key, value] of Object.entries(source)) {
    if (!known.has(key)) extra[key] = value;
  }
  for (const def of FIELDS[category]) {
    const value = source[def.key];
    if (typeof value === "string") fields[def.key] = value;
    else {
      fields[def.key] = "";
      if (value !== undefined && value !== null) extra[def.key] = value;
    }
  }
  let relations: Relation[] = [];
  if (hasRelations(category) && source.relations !== undefined) {
    if (Array.isArray(source.relations)) relations = source.relations.map(parseRelation);
    else if (source.relations !== null) extra.relations = source.relations;
  }
  return { fields, relations, extra };
}

/** Builds the JSON object to save: preserved keys first, then the edited fields. */
export function serializeDetails(
  category: EntryCategory,
  form: DetailsForm,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...form.extra };
  for (const def of FIELDS[category]) {
    const value = form.fields[def.key] ?? "";
    if (value.trim() !== "") {
      out[def.key] = value;
      continue;
    }
    // Emptied by the author: the key goes away (an unexpected value stays in extra).
    if (!(def.key in form.extra)) delete out[def.key];
  }
  if (hasRelations(category) && form.relations.length > 0) {
    out.relations = form.relations.map((r) => ({
      ...r.extra,
      targetId: r.targetId,
      kind: r.kind,
      note: r.note,
    }));
  }
  return out;
}

/** Relations of a character entry read from its raw details (for inverse relations). */
export function relationsOf(details: unknown): Relation[] {
  return parseDetails(BibleCategory.BibleCharacter, details).relations;
}

/** Client-side validation of the form; returns Italian messages (empty when valid). */
export function validateEntry(
  name: string,
  category: EntryCategory,
  form: DetailsForm,
  selfId: string,
): string[] {
  const errors: string[] = [];
  if (name.trim() === "") errors.push("Il nome è obbligatorio.");
  if (hasRelations(category)) {
    form.relations.forEach((r, i) => {
      if (r.targetId === "") errors.push(`Relazione ${i + 1}: scegli il personaggio collegato.`);
      else if (selfId !== "" && r.targetId === selfId) {
        errors.push(
          `Relazione ${i + 1}: un personaggio non può essere in relazione con sé stesso.`,
        );
      }
    });
  }
  return errors;
}

/** True when two form models would serialize to the same JSON. */
export function sameDetails(category: EntryCategory, a: DetailsForm, b: DetailsForm): boolean {
  return (
    JSON.stringify(serializeDetails(category, a)) === JSON.stringify(serializeDetails(category, b))
  );
}
