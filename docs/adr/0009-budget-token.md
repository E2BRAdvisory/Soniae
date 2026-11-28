# ADR 0009 — Budget dei token

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | FR-03.1 |
| Devia dalla specifica? | No |

## Contesto

Il budget di FR-03.1 richiede la finestra di contesto del modello, ma l'endpoint OpenAI `/models` non la espone. Il context packer deve stimare i token senza un tokenizer per ogni famiglia di modelli.

## Decisione

- `RoleProfile.context_window`: letto in automatico da Ollama (`/api/show`) e LM Studio (`/api/v0/models`), altrimenti inserito dall'utente. Se vale 0 il packer usa 8192 (`engine.DefaultContextWindow`).
- Stimatore euristico per famiglia di modelli (`internal/engine/context_packer.go`): `EstimateTokensFor(model, testo)` = ceil(caratteri / caratteri-per-token × 1,10). La famiglia si ricava dal nome del modello in minuscolo, con il primo riscontro che vince. Il margine è il 10%.

  | Famiglia (sottostringa del nome) | Caratteri per token |
  | --- | --- |
  | `qwen`, `llama`, `mistral`, `mixtral`, `deepseek`, `phi` | 3,0 |
  | nome sconosciuto (default) | 3,0 |
  | `gemma` | 3,3 |
  | `gpt`, `claude`, `gemini` | 3,5 |

  `EstimateTokens(testo)` equivale a `EstimateTokensFor("", testo)`. Ogni messaggio aggiunge 8 token di cornice.
- Budget del prompt = `ContextWindow` (8192 se 0) − `MaxOutputTokens` − system prompt del profilo (stimato, più la cornice del messaggio). Il system prompt del profilo è quello che `llm.ApplyProfile` antepone.
- Ordine di taglio quando il prompt non entra, ogni volta dall'elemento meno importante:
  1. paragrafi della scena precedente, dal più vecchio, fino a lasciarne uno;
  2. riassunti dei capitoli, dal più vecchio;
  3. schede della Story Bible per priorità inversa: cronologia, lore, luoghi, personaggi (in una categoria si taglia l'ultima restituita dallo store; le categorie sconosciute vanno per ultime);
  4. l'ultimo paragrafo rimasto della scena precedente.

  Il testo attuale della scena, il beat e il system prompt di Soniae non si tagliano mai. `PackReport.Excluded` elenca ciò che è stato escluso.
- Se anche così non entra, `Pack` restituisce `domain.ErrContextOverflow`, che il servizio espone come codice `context_overflow`. L'errore arriva nella fase `assembling`, **prima di qualsiasi chiamata al provider** e prima della snapshot della bozza, quindi non lascia revisioni.
- `count_tokens` / `countTokens` (Anthropic, Gemini) restano per M7, solo sul payload finale.

### Misure (Ollama, M3)

Prosa italiana di 4998 caratteri; i `prompt_tokens` comprendono il template di chat:

| Modello | Token misurati |
| --- | --- |
| `qwen3:0.6b` | 1625 e 1505 (due campioni) |
| `gemma3:1b-it-qat` | 1402 e 1284 (due campioni) |
| `phi4-mini` | 1360 |

Il campione più denso, 1625 token su `qwen3`, vale circa 3,08 caratteri per token: il default di 3,0 più il margine del 10% lo copre. Per `gemma` il rapporto misurato è tra 3,6 e 3,9, quindi 3,3 è prudente.

## Alternative considerate

- Tokenizer locali per ogni famiglia: dipendenze pesanti, spesso con CGO.
- Chiamare `count_tokens` a ogni passo: lento e con costi di rete.

## Conseguenze

- Le stime sono approssimate e pessimistiche: il margine evita gli overflow, a costo di usare meno contesto.
- Un nome di modello non riconosciuto usa 3,0, la stima più prudente tra quelle in tabella.
- Se la finestra non è nota e vale 8192, un contesto ricco può essere tagliato più del necessario: l'autore può inserire la finestra reale nel profilo.

## Verifica (M2)

Il driver OpenAI-compatible (`internal/llm/client_openai.go`, `Models`) legge la finestra di contesto così:

- **Ollama, verificato su un'istanza reale** (`POST /api/show`): la finestra è in `model_info.<architettura>.context_length`. Valori letti: `qwen3:0.6b` 40960, `phi4-mini` 131072, `gemma3:1b-it-qat` 32768. Alcuni modelli cloud esposti da Ollama restituiscono 0: in quel caso la finestra resta sconosciuta (`contextWindow` 0) e la inserisce l'utente. Il test facoltativo è `task test-ollama` (`internal/llm/ollama_integration_test.go`).
- **LM Studio** (`/api/v0/models`, campo `max_context_length`): implementato ma **non verificato**, perché il server non era disponibile.
- **OpenRouter e vLLM**: la finestra arriva da `/models` (`context_length` per OpenRouter, `max_model_len` per vLLM). Implementato ma **non verificato** su server reali; i test usano risposte simulate.
