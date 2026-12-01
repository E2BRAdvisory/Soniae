import { ProviderKind } from "../../lib/backend";

export interface ProviderPreset {
  label: string;
  name: string;
  baseUrl: string;
  kind: ProviderKind;
  /** Cloud endpoints need an API key; local ones (Ollama, LM Studio) do not. */
  requiresKey: boolean;
}

/** Quick presets (FR-02.1): local and cloud endpoints, one per supported driver family. */
export const PRESETS: readonly ProviderPreset[] = [
  {
    label: "Ollama",
    name: "Ollama",
    baseUrl: "http://localhost:11434/v1",
    kind: ProviderKind.ProviderOpenAICompatible,
    requiresKey: false,
  },
  {
    label: "LM Studio",
    name: "LM Studio",
    baseUrl: "http://localhost:1234/v1",
    kind: ProviderKind.ProviderOpenAICompatible,
    requiresKey: false,
  },
  {
    label: "OpenAI",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    kind: ProviderKind.ProviderOpenAICompatible,
    requiresKey: true,
  },
  {
    label: "OpenRouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    kind: ProviderKind.ProviderOpenAICompatible,
    requiresKey: true,
  },
  {
    label: "Anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com",
    kind: ProviderKind.ProviderAnthropic,
    requiresKey: true,
  },
  {
    label: "Google Gemini",
    name: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    kind: ProviderKind.ProviderGemini,
    requiresKey: true,
  },
];

export const KIND_OPTIONS: readonly { value: ProviderKind; label: string }[] = [
  { value: ProviderKind.ProviderOpenAICompatible, label: "OpenAI-compatible" },
  { value: ProviderKind.ProviderAnthropic, label: "Anthropic" },
  { value: ProviderKind.ProviderGemini, label: "Gemini" },
];

/** Whether the provider being edited needs an API key (cloud kinds and cloud presets). */
export function requiresApiKey(kind: ProviderKind, baseUrl: string): boolean {
  if (kind !== ProviderKind.ProviderOpenAICompatible) return true;
  const url = baseUrl.trim().replace(/\/+$/, "");
  return PRESETS.some((p) => p.requiresKey && p.baseUrl === url);
}

export function kindLabel(kind: string): string {
  return KIND_OPTIONS.find((k) => k.value === kind)?.label ?? kind;
}

/**
 * Mirrors the backend (normalizeBaseURL): absolute http(s) URL with a host,
 * no credentials, query or fragment. Returns an Italian message or null.
 */
export function validateBaseUrl(raw: string): string | null {
  const value = raw.trim();
  if (value === "") return "Inserisci l'URL base del provider.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "L'URL deve essere assoluto, per esempio http://localhost:11434/v1.";
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.host === "") {
    return "L'URL deve essere assoluto e iniziare con http:// o https://.";
  }
  const authority = value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/)[0] ?? "";
  if (authority.includes("@") || value.includes("?") || value.includes("#")) {
    return "L'URL non può contenere credenziali, parametri di query o frammenti.";
  }
  return null;
}

export interface ProviderForm {
  name: string;
  kind: ProviderKind;
  baseUrl: string;
}

export type ProviderFormErrors = Partial<Record<"name" | "baseUrl", string>>;

export function validateProviderForm(f: ProviderForm): ProviderFormErrors {
  const errors: ProviderFormErrors = {};
  if (f.name.trim() === "") errors.name = "Inserisci un nome.";
  const url = validateBaseUrl(f.baseUrl);
  if (url) errors.baseUrl = url;
  return errors;
}
