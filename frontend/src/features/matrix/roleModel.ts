import { ProviderKind, Role, type RoleMatrix, type RoleProfile } from "../../lib/backend";

export const ROLE_KEYS = ["writer", "reviewer", "summarizer"] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_INFO: Record<RoleKey, { role: Role; label: string; note: string }> = {
  writer: { role: Role.RoleWriter, label: "Writer", note: "Scrive la bozza della scena." },
  reviewer: {
    role: Role.RoleReviewer,
    label: "Reviewer",
    note: "Valuta la bozza e produce il rapporto di revisione.",
  },
  summarizer: {
    role: Role.RoleSummarizer,
    label: "Summarizer",
    note: "Riassume le scene approvate e i capitoli.",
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

/** Anthropic turns Extended Thinking on from this budget (tokens) and ignores temperature/top-p. */
export const ANTHROPIC_MIN_THINKING_BUDGET = 1024;

/** Hint under «Budget di ragionamento», specific to the provider kind and the typed value. */
export function budgetHint(kind: ProviderKind | undefined, budget: string): string {
  const n = INTEGER.test(budget.trim()) ? Number(budget.trim()) : null;
  switch (kind) {
    case ProviderKind.ProviderAnthropic:
      return n !== null && n >= ANTHROPIC_MIN_THINKING_BUDGET
        ? "Extended Thinking attivo: temperature e top-p non vengono inviate."
        : `Da ${ANTHROPIC_MIN_THINKING_BUDGET} token in su attiva l'Extended Thinking e disattiva temperature e top-p; 0 = disattivato.`;
    case ProviderKind.ProviderGemini:
      return "Per Gemini è il Thinking Budget (token); 0 = disattivato.";
    default:
      return "Token di thinking; 0 = disattivato";
  }
}

/** Hint under «Sforzo di ragionamento», specific to the provider kind. */
export function effortHint(kind: ProviderKind | undefined): string {
  switch (kind) {
    case ProviderKind.ProviderAnthropic:
      return "Con Anthropic il ragionamento si regola con il budget (da 1024 token in su).";
    case ProviderKind.ProviderGemini:
      return "Con «none» il Thinking Budget di Gemini viene impostato a 0.";
    default:
      return EFFORT_HINT;
  }
}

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
