import type { ProjectSettings } from "../../lib/backend";

export interface CriterionRow {
  name: string;
  weight: string;
}

export interface Form {
  contextParagraphs: string;
  refineThreshold: string;
  refineMaxLoops: string;
  criteria: CriterionRow[];
}

/** Ranges enforced by the backend (internal/domain/project.go). */
export const MAX_CONTEXT_PARAGRAPHS = 50;
export const MAX_THRESHOLD = 10;
export const MAX_LOOPS = 3;

export function toForm(s: ProjectSettings): Form {
  return {
    contextParagraphs: String(s.contextParagraphs),
    refineThreshold: String(s.refineThreshold),
    refineMaxLoops: String(s.refineMaxLoops),
    criteria: (s.reviewCriteria ?? []).map((c) => ({ name: c.name, weight: String(c.weight) })),
  };
}

function toNumber(text: string): number {
  return text.trim() === "" ? NaN : Number(text.replace(",", "."));
}

/** Validates the form; returns Italian messages or the settings to save. */
export function parseSettings(f: Form): { errors: string[] } | { settings: ProjectSettings } {
  const errors: string[] = [];
  const paragraphs = toNumber(f.contextParagraphs);
  if (!Number.isInteger(paragraphs) || paragraphs < 0 || paragraphs > MAX_CONTEXT_PARAGRAPHS) {
    errors.push(
      `I paragrafi di contesto devono essere un intero tra 0 e ${MAX_CONTEXT_PARAGRAPHS}.`,
    );
  }
  const threshold = toNumber(f.refineThreshold);
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > MAX_THRESHOLD) {
    errors.push(`La soglia deve essere un numero tra 0 e ${MAX_THRESHOLD}.`);
  }
  const loops = toNumber(f.refineMaxLoops);
  if (!Number.isInteger(loops) || loops < 0 || loops > MAX_LOOPS) {
    errors.push(`I cicli di Auto-Refine devono essere un intero tra 0 e ${MAX_LOOPS}.`);
  }
  const seen = new Set<string>();
  const criteria = f.criteria.map((c, i) => {
    const name = c.name.trim();
    const weight = toNumber(c.weight);
    if (name === "") errors.push(`Criterio ${i + 1}: il nome è obbligatorio.`);
    else if (seen.has(name.toLowerCase())) errors.push(`Criterio «${name}»: nome duplicato.`);
    seen.add(name.toLowerCase());
    if (!Number.isFinite(weight) || weight < 0) {
      errors.push(`Criterio ${i + 1}: il peso deve essere un numero non negativo.`);
    }
    return { name, weight };
  });
  if (errors.length > 0) return { errors };
  return {
    settings: {
      contextParagraphs: paragraphs,
      refineThreshold: threshold,
      refineMaxLoops: loops,
      reviewCriteria: criteria,
    },
  };
}
