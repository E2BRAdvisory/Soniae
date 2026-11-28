import { Role, type RoleMatrix, type RoleProfile } from "../../lib/backend";

export const ROLE_KEYS = ["writer", "reviewer", "summarizer"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_INFO: Record<RoleKey, { role: Role; label: string; note: string }> = {
  writer: { role: Role.RoleWriter, label: "Writer", note: "Scrive la bozza della scena." },
  reviewer: {
    role: Role.RoleReviewer,
    label: "Reviewer",
    note: "Valuta la bozza. Sarà usato dal Revisore (M5): per ora il profilo viene solo salvato.",
  },
  summarizer: {
    role: Role.RoleSummarizer,
    label: "Summarizer",
    note: "Riassume i capitoli. Sarà usato dal riassunto progressivo (M5): per ora il profilo viene solo salvato.",
  },
};

export const EFFORT_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "", label: "Predefinito del provider" },
  { value: "none", label: "none" },
  { value: "minimal", label: "minimal" },
  { value: "low", label: "low" },
  { value: "medium", label: "medium" },
  { value: "high", label: "high" },
];

export const EFFORT_HINT =
  "Per i modelli locali con thinking (Ollama, LM Studio) conviene none: senza, il ragionamento può consumare tutti i token.";

/** Text form of a profile: every field is a string so the author can type freely. */
export interface RoleForm {
  providerId: string;
  model: string;
  temperature: string;
  topP: string;
  maxOutputTokens: string;
  contextWindow: string;
  systemPrompt: string;
  reasoningBudget: string;
  reasoningEffort: string;
}

export type RoleField = keyof RoleForm;
export type RoleFormErrors = Partial<Record<RoleField, string>>;
export type MatrixForms = Record<RoleKey, RoleForm>;

function num(n: number): string {
  return String(n).replace(".", ",");
}

export function toRoleForm(p: RoleProfile): RoleForm {
  return {
    providerId: p.providerId,
    model: p.model,
    temperature: num(p.temperature),
    topP: p.topP === null || p.topP === undefined ? "" : num(p.topP),
    maxOutputTokens: String(p.maxOutputTokens),
    contextWindow: String(p.contextWindow),
    systemPrompt: p.systemPrompt,
    reasoningBudget: String(p.reasoningBudget),
    reasoningEffort: p.reasoningEffort ?? "",
  };
}

export function toForms(m: RoleMatrix): MatrixForms {
  return {
    writer: toRoleForm(m.writer),
    reviewer: toRoleForm(m.reviewer),
    summarizer: toRoleForm(m.summarizer),
  };
}

const DECIMAL = /^\d+([.,]\d+)?$/;
const INTEGER = /^\d+$/;

function parseDecimal(v: string): number | null {
  const t = v.trim();
  return DECIMAL.test(t) ? Number(t.replace(",", ".")) : null;
}

function parseInteger(v: string): number | null {
  const t = v.trim();
  return INTEGER.test(t) ? Number(t) : null;
}

/** Validates like SetRoleMatrix (ADR 0006/0012) and builds the profile of one role. */
export function parseRoleForm(
  key: RoleKey,
  f: RoleForm,
  providerIds: ReadonlySet<string>,
): { profile: RoleProfile } | { errors: RoleFormErrors } {
  const errors: RoleFormErrors = {};
  const providerId = f.providerId;
  const model = f.model.trim();
  if (providerId !== "" && !providerIds.has(providerId)) {
    errors.providerId = "Il provider scelto non esiste più.";
  }
  if (providerId !== "" && model === "") errors.model = "Scegli o scrivi il modello.";

  const temperature = parseDecimal(f.temperature);
  if (temperature === null || temperature > 2) errors.temperature = "Un numero da 0 a 2.";

  let topP: number | null = null;
  if (f.topP.trim() !== "") {
    topP = parseDecimal(f.topP);
    if (topP === null || topP > 1) errors.topP = "Un numero da 0 a 1, oppure vuoto.";
  }

  const maxOutputTokens = parseInteger(f.maxOutputTokens);
  if (maxOutputTokens === null || maxOutputTokens <= 0) {
    errors.maxOutputTokens = "Un intero maggiore di 0.";
  }
  const contextWindow = parseInteger(f.contextWindow);
  if (contextWindow === null) errors.contextWindow = "Un intero da 0 in su (0 = predefinita).";
  const reasoningBudget = parseInteger(f.reasoningBudget);
  if (reasoningBudget === null) errors.reasoningBudget = "Un intero da 0 in su (0 = nessuno).";
  if (!EFFORT_OPTIONS.some((o) => o.value === f.reasoningEffort)) {
    errors.reasoningEffort = "Valore non valido.";
  }

  if (Object.keys(errors).length > 0) return { errors };
  return {
    profile: {
      role: ROLE_INFO[key].role,
      providerId,
      model: providerId === "" ? "" : model,
      temperature: temperature as number,
      topP,
      maxOutputTokens: maxOutputTokens as number,
      systemPrompt: f.systemPrompt,
      reasoningBudget: reasoningBudget as number,
      reasoningEffort: f.reasoningEffort,
      contextWindow: contextWindow as number,
    },
  };
}

export function sameForm(a: RoleForm, b: RoleForm): boolean {
  return (Object.keys(a) as RoleField[]).every((k) => a[k] === b[k]);
}

export function sameForms(a: MatrixForms, b: MatrixForms): boolean {
  return ROLE_KEYS.every((k) => sameForm(a[k], b[k]));
}
