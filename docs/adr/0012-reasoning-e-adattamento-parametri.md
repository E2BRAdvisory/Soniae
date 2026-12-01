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
- Verificato solo con Ollama reale; l'adattamento ai modelli OpenAI è provato con server simulati.

## Driver Anthropic e Gemini (M7)

Dal M7 i driver Anthropic e Gemini sono nel codice ([ADR 0018](0018-driver-anthropic-gemini-cache-consumo.md)). A differenza delle API OpenAI-compatible, questi due accettano un budget in token: `Request.ReasoningBudget` (`internal/llm/llm.go`) porta quello del profilo.

- **Precedenza** (`llm.ApplyProfile`, `thinkingBudgetFor` in `internal/llm/driver_common.go`). Un `reasoningEffort` esplicito vince sempre: `ReasoningBudget` della richiesta resta 0 e Anthropic e Gemini ricavano il budget dall'effort. Se l'effort è vuoto, la richiesta porta il `reasoningBudget` esatto del profilo (e, per l'OpenAI-compatible, l'effort ricavato da esso come prima). Nei driver, `none` spegne il thinking, un budget positivo vince su un effort ricavato, altrimenti si usa la tabella sotto.
- **Effort e budget.** `none` spegne il thinking. `minimal` 1024, `low` 2048, `medium` 8192, `high` 16384 token. Effort e budget entrambi vuoti: non si invia nulla.
- **Anthropic.** Con thinking attivo il budget è almeno 1024 e **minore di `max_tokens`** (`budget_tokens < max_tokens`): si limita a `max_tokens − 1`. `max_tokens` non si alza mai (è la riserva di output già calcolata dal packer); se `max_tokens` è 1024 o meno non resta spazio per il minimo e il thinking resta spento. Con il thinking attivo `temperature` e `top_p` si omettono (l'API li rifiuta); senza, `temperature` è limitata a 0–1 e, se un modello rifiuta `temperature` con `top_p`, il driver ripete una volta senza `top_p` e lo ricorda per modello. Se `MaxOutputTokens` vale 0, `max_tokens` è 4096 (campo obbligatorio dell'API). Le chiamate JSON usano un tool forzato e **non** usano il thinking.
- **Gemini.** Il budget inviato è `min(budget, MaxTokens/2)`, perché i token di thinking contano nel limite di output e metà resta alla risposta; `includeThoughts` è vero solo se il budget è positivo. Con effort `none` si invia `thinkingBudget: 0`. Un modello che rifiuta `thinkingConfig` lo ottiene omesso (ricordato per modello).
- **`reasoning_exhausted`** vale anche per questi driver: fine per lunghezza, thinking ricevuto e nessun testo.
- Da verificare con provider reali: tutto è provato solo con server simulati (`httptest`).
