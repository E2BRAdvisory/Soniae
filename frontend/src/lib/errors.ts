/**
 * Errors of the Go bindings. A failed call rejects with a RuntimeError whose
 * `cause` is { code, message, retryAfterSeconds? } (docs/contratto-servizi.md).
 * The UI decides on `code`, never on the English `message`.
 */

export const ERROR_CODES = [
  "not_found",
  "invalid_input",
  "invalid_hierarchy",
  "draft_conflict",
  "scene_busy",
  "mode_not_available",
  "context_overflow",
  "stale_base",
  "empty_response",
  "shutting_down",
  "no_project_open",
  "project_locked",
  "newer_schema",
  "canceled",
  "auth",
  "rate_limited",
  "context_length",
  "provider_bad_request",
  "provider_unavailable",
  "invalid_json",
  "review_invalid_json",
  "summary_invalid_json",
  "role_not_configured",
  "unsupported_kind",
  "keyring_unavailable",
  "nothing_to_export",
  "io_error",
  "file_exists",
  "reasoning_exhausted",
  "internal",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface AppError {
  code: ErrorCode;
  /** Raw (English) message from Go: for logs and diagnostics, not for the user. */
  message: string;
  /** Seconds to wait, set for rate_limited when the provider says so. */
  retryAfterSeconds?: number;
}

const KNOWN = new Set<string>(ERROR_CODES);

/** Reads code, message and retryAfterSeconds from a binding error. */
export function toAppError(err: unknown): AppError {
  const cause = (err as { cause?: unknown } | null)?.cause;
  if (cause && typeof cause === "object") {
    const c = cause as { code?: unknown; message?: unknown; retryAfterSeconds?: unknown };
    const code: ErrorCode =
      typeof c.code === "string" && KNOWN.has(c.code) ? (c.code as ErrorCode) : "internal";
    const out: AppError = {
      code,
      message: typeof c.message === "string" ? c.message : "internal error",
    };
    if (typeof c.retryAfterSeconds === "number" && c.retryAfterSeconds > 0) {
      out.retryAfterSeconds = c.retryAfterSeconds;
    }
    return out;
  }
  return { code: "internal", message: err instanceof Error ? err.message : String(err) };
}

export function errorCode(err: unknown): ErrorCode {
  return toAppError(err).code;
}

const MESSAGES: Record<ErrorCode, string> = {
  not_found: "Elemento non trovato: potrebbe essere stato eliminato o spostato.",
  invalid_input: "I dati inseriti non sono validi.",
  invalid_hierarchy:
    "Questa posizione non è valida: gli atti contengono capitoli e i capitoli scene.",
  draft_conflict: "La bozza è stata modificata altrove.",
  scene_busy: "Sulla scena è già in corso una generazione.",
  mode_not_available: "Questa modalità di generazione non è ancora disponibile.",
  context_overflow:
    "Il contesto della scena supera il budget del modello: alza la finestra di contesto nel profilo o accorcia il testo.",
  stale_base:
    "La scena è cambiata dopo l'avvio della generazione: ricaricala e rivedi le modifiche.",
  empty_response: "Il modello non ha prodotto testo.",
  shutting_down: "L'app si sta chiudendo.",
  no_project_open: "Nessun progetto aperto.",
  project_locked: "Il progetto è già aperto in un'altra finestra o in un altro processo.",
  newer_schema:
    "Il progetto è stato creato da una versione più recente di Soniae: aggiorna l'app per aprirlo.",
  canceled: "Operazione annullata.",
  auth: "Il provider ha rifiutato la chiave API: controllala nella Model Matrix.",
  rate_limited: "Troppe richieste o quota esaurita presso il provider.",
  context_length: "Il testo supera la finestra di contesto del modello.",
  provider_bad_request: "Il provider ha rifiutato la richiesta.",
  provider_unavailable: "Il provider non risponde.",
  invalid_json: "Il provider non ha restituito un JSON valido.",
  review_invalid_json:
    "Il Revisore non ha restituito un rapporto valido, nemmeno al secondo tentativo. Il testo del Writer è salvato: puoi accettarlo o riprovare la revisione.",
  summary_invalid_json:
    "Il Riassuntore non ha restituito un riassunto valido: la scena è approvata, ma il suo riassunto manca.",
  role_not_configured:
    "Il ruolo non ha un provider e un modello assegnati: configurali nella Model Matrix.",
  unsupported_kind: "Questo tipo di provider non è ancora supportato.",
  keyring_unavailable:
    "Il portachiavi del sistema non è disponibile: la chiave API non può essere salvata.",
  nothing_to_export:
    "Non c'è niente da esportare: nessuna scena con testo corrisponde agli stati scelti.",
  io_error:
    "Non sono riuscito a scrivere il file: controlla che la cartella esista e che tu possa scriverci.",
  file_exists: "Esiste già un file con questo nome nella destinazione scelta.",
  reasoning_exhausted:
    "Il modello ha speso tutti i token nel ragionamento: alza i token di output o imposta lo sforzo di ragionamento su «none».",
  internal: "Errore interno. Riprova; se persiste, controlla i log dell'app.",
};

/** User-facing Italian message for an error code. */
export function messageForCode(code: ErrorCode, retryAfterSeconds?: number): string {
  const base = MESSAGES[code];
  if (code === "rate_limited" && retryAfterSeconds) {
    return `${base} Riprova tra ${retryAfterSeconds} s.`;
  }
  return base;
}

/** User-facing Italian message for any error thrown by a binding. */
export function userMessage(err: unknown): string {
  const { code, retryAfterSeconds } = toAppError(err);
  return messageForCode(code, retryAfterSeconds);
}
