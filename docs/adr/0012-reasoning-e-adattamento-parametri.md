# ADR 0012 — Reasoning dei modelli e adattamento dei parametri

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | FR-02.1, FR-02.3 (Thinking/Reasoning Budget), TR-01 |
| Devia dalla specifica? | No: precisa FR-02.3 con un campo in più nel profilo del ruolo (`reasoningEffort`) |

## Contesto

FR-02.3 prevede per ogni ruolo un budget di thinking/reasoning (`RoleProfile.reasoningBudget`, in token). Le API OpenAI-compatible però non accettano un budget: accettano `reasoning_effort` (`none`, `minimal`, `low`, `medium`, `high`).

Prove reali con `qwen3:0.6b` su Ollama (endpoint `/v1/chat/completions`):

- senza `reasoning_effort` il modello ragiona fino a esaurire `max_tokens`: la risposta termina con `finish_reason: "length"` e il testo è vuoto;
- con `"none"` risponde subito;
- con `"low"` il ragionamento non basta a lasciare spazio al testo.

Inoltre i modelli OpenAI recenti rifiutano `max_tokens` (vogliono `max_completion_tokens`) e ogni `temperature` diversa dal default, e alcuni server non conoscono `reasoning_effort`.

## Decisione

- **Nuovo campo `RoleProfile.reasoningEffort`** (`internal/domain/provider.go`): stringa, vuota oppure una tra `none`, `minimal`, `low`, `medium`, `high`. Vuota significa «predefinito del provider»: non si invia nulla. `SetRoleMatrix` rifiuta altri valori con `invalid_input`. Il default della matrice lascia il campo vuoto, per non imporre nulla ai provider cloud.
- **`llm.ApplyProfile`** (`internal/llm/registry.go`) copia il profilo nella richiesta. Un `reasoningEffort` esplicito vince, anche `none`. Se è vuoto, l'effort è derivato da `reasoningBudget`: 0 non invia nulla, fino a 2048 `low`, fino a 8192 `medium`, oltre `high`.
- **Adattamento per modello** nel driver OpenAI-compatible (`open` in `internal/llm/client_openai.go`). Se il server risponde 400 o 422 rifiutando un parametro, la richiesta è ripetuta con la correzione, al massimo 4 tentativi:
  - `max_tokens` rifiutato: si invia `max_completion_tokens`;
  - `temperature` rifiutata: si omette;
  - `reasoning_effort` rifiutato: si omette.

  La correzione è ricordata per modello nell'istanza del driver, e il registro tiene in cache un driver per provider (`Registry.ForProvider`): lo ricostruisce solo se cambiano kind, base URL o chiave API (la chiave entra nell'impronta come hash SHA-256). Così la correzione vale per tutte le richieste successive allo stesso modello, e il giro in più si paga una volta sola. Ogni parametro è corretto una volta sola per richiesta.
- **`ErrReasoningExhausted`** (`internal/llm/llm.go`), codice di servizio `reasoning_exhausted` (`internal/services/errors.go`): lo stream termina con `finish_reason: "length"`, è arrivato ragionamento e non è arrivato alcun testo. Il messaggio invita ad alzare `maxOutputTokens` o a impostare l'effort a `none`.
- **`Chunk.FinishReason`**: l'ultimo chunk riporta il motivo di fine quando il provider lo comunica. `length` con testo non vuoto significa risposta troncata dal limite di token; chi consuma lo stream decide se trattarla come errore.
- **Suggerimento per la Model Matrix**: per i modelli locali con thinking (Ollama, LM Studio) consigliare `none`. Vedi `docs/contratto-servizi.md`.

## Alternative considerate

- Tradurre sempre il budget in token (`max_tokens` aumentato del budget): non è supportato in modo uniforme e consuma contesto.
- Un elenco fisso di modelli che richiedono `max_completion_tokens`: invecchia a ogni nuovo modello. La reazione all'errore del server non richiede manutenzione.
- Impostare `none` come default: toglierebbe il ragionamento ai modelli cloud che lo usano bene, .

## Conseguenze

- Con un modello thinking locale e effort vuoto, la prima generazione può fallire con `reasoning_exhausted`: l'interfaccia deve proporre `none` o più token.
- Con un modello che rifiuta un parametro ogni richiesta può costare un tentativo in più, finché il registro non riusa i driver.
- L'adattamento riconosce il rifiuto dal testo dell'errore del server (parole come «unsupported»): un server con messaggi atipici può non essere riconosciuto e restituisce `provider_bad_request`.
- I driver Anthropic e Gemini non esistono ancora (previsti in M7): il loro uso di budget ed effort sarà da decidere allora.
- Verificato solo con Ollama reale; l'adattamento ai modelli OpenAI è provato con server simulati.
