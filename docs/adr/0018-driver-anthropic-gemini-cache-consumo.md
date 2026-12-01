# ADR 0018 — Driver Anthropic e Gemini, caching e consumo

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-12-01 |
| Requisiti interessati | TR-01, FR-02.1, FR-02.3, FR-03.1, TR-05 |
| Devia dalla specifica? | No: realizza i driver Anthropic e Gemini di TR-01 e il consumo di token di TR-05 |

## Contesto

Fino a M6 solo il driver OpenAI-compatible esisteva; i provider `anthropic` e `gemini` si potevano registrare ma rispondevano `unsupported_kind`. TR-01 prevede per Anthropic Extended Thinking e Prompt Caching, per Gemini Thinking Budget e Context Caching. TR-05 vuole il consumo di token per ruolo nella Model Matrix.

Questo ADR raccoglie quello che non sta già negli altri: i budget di thinking sono nell'[emendamento di ADR 0012](0012-reasoning-e-adattamento-parametri.md#driver-anthropic-e-gemini-m7), il prefisso stabile e `CountTokens` nell'[emendamento M7 di ADR 0009](0009-budget-token.md#emendamento-m7), lo schema del consumo in [ADR 0005](0005-integrazioni-schema.md), l'evento `soniae:usage` in [ADR 0011](0011-contratto-eventi-tipizzato.md).

## Decisione

### Interfacce (`internal/llm`)

- Nuovi campi neutri: `Message.CacheBreakpoint` (fine del prefisso cacheable, mai serializzato), `Request.ReasoningBudget`, `Usage.CacheWriteTokens`. Interfaccia facoltativa `TokenCounter` (`CountTokens(ctx, Request) (int, error)`), implementata da Anthropic e Gemini, non dall'OpenAI-compatible.
- `Usage.InputTokens` è sempre il prompt intero, con i token letti e scritti in cache inclusi; `CachedTokens` e `CacheWriteTokens` ne sono parti. Anthropic riporta in `input_tokens` solo la parte dopo l'ultimo breakpoint: il driver somma letture e scritture di cache.
- `NewRegistry` registra le tre fabbriche (`NewOpenAI`, `NewAnthropic`, `NewGemini`). Il motore continua a conoscere solo i ruoli. `unsupported_kind` resta per un tipo di provider sconosciuto.
- Codice condiviso in `driver_common.go`: client HTTP con soli redirect sullo stesso host, errori tipizzati con la chiave oscurata, lettura SSE, emissione dei chunk con TTFT, `Ping` (richiesta minima da al massimo 8 token, chiusa al primo delta).

### Anthropic (`client_anthropic.go`)

- Messages API in streaming, `anthropic-version: 2023-06-01`, chiave nell'intestazione `x-api-key`. Base URL predefinito `https://api.anthropic.com`; un `/v1` finale si toglie.
- `thinking_delta` diventa `ReasoningDelta`, `text_delta` diventa `Delta`.
- **Prompt Caching:** `cache_control: ephemeral` sull'ultimo blocco di sistema e su ogni messaggio con `CacheBreakpoint`, al massimo 4 punti (vincono i primi). I messaggi vuoti si scartano (l'API rifiuta blocchi di testo vuoti); due messaggi dello stesso ruolo di fila diventano un solo turno con più blocchi.
- **JSON** (Reviewer, Summarizer): tool forzato con `input_schema` uguale allo schema; il JSON è il `partial_json` del tool. Niente thinking (l'API non lo ammette con tool forzato). Al massimo due chiamate se l'output non è JSON valido.
- **Modelli:** `GET /v1/models` con paginazione; la finestra viene da `max_input_tokens`, altrimenti 200000 per i modelli `claude*` e 0 (sconosciuta) per gli altri.
- **`count_tokens`:** `POST /v1/messages/count_tokens` sullo stesso corpo, senza i parametri di campionamento.

### Gemini (`client_gemini.go`)

- `streamGenerateContent?alt=sse`, chiave nell'intestazione `x-goog-api-key` (mai nell'URL). Base URL predefinito `https://generativelanguage.googleapis.com/v1beta`; un host nudo riceve `/v1beta`.
- Le parti con `thought` diventano `ReasoningDelta`; i token di thinking si contano come output.
- **Context Caching:** la cache implicita del servizio non richiede nulla. In più, se il prefisso (system più messaggi fino all'ultimo `CacheBreakpoint`) supera circa 4096 token stimati, il driver crea una cache esplicita (`cachedContents`, TTL 600 s) e le richieste seguenti inviano solo il resto. Una voce non si riusa a meno di 30 s dalla scadenza; dopo una creazione fallita il prefisso non si riprova per 5 minuti; al massimo 32 voci. Se una richiesta con cache riceve un 4xx (esclusi 401 e 429) la cache è scartata e la richiesta si ripete senza.
- **JSON:** `responseMimeType: application/json` con `responseJsonSchema` (lo schema com'è); se il server rifiuta il campo, ricade su `responseSchema` senza `additionalProperties`.
- **Modelli:** `GET models` con paginazione, solo quelli con `generateContent`; la finestra è `inputTokenLimit`.
- **`countTokens`:** `models/{m}:countTokens` con `generateContentRequest`.
- Un prompt o una risposta bloccati dal provider sono `provider_bad_request` con il motivo.

### Integrità dello stream

Uno stream che è già partito e finisce prima del segnale di fine del provider è un errore `provider_unavailable` («stream interrupted»), non un successo con testo parziale: OpenAI-compatible senza `[DONE]` né `finish_reason`, Anthropic senza `message_stop`, Gemini senza `finishReason`. Uno stream senza alcun dato resta `empty_response`. Il testo già arrivato resta una proposta parziale ([ADR 0015](0015-macchina-stati-scena-partial-draft.md)).

### Errori e segreti

- `classify` riconosce i codici di Anthropic e Gemini (`permission_*`, `RESOURCE_EXHAUSTED`, `overloaded`, `UNAVAILABLE`, `INVALID_ARGUMENT`, `NOT_FOUND`).
- I messaggi d'errore oscurano la chiave anche quando il server la restituisce in un'intestazione `x-api-key` o `x-goog-api-key` o in una query `?key=`.

### Consumo e stato dei provider

- Il motore chiama `Listener.Usage` dopo ogni chiamata (Writer, Reviewer, Summarizer), anche se salvare in `llm_usage` è fallito. `StudioService` lo emette come `soniae:usage`.
- `StudioService.UsageSummary(sinceISO)` e `RecentUsage(limit)` leggono il consumo; la Model Matrix parte da un carico completo e poi somma gli eventi.
- `ProviderService.CheckProviders()` controlla in parallelo tutti i provider (al massimo 4 insieme, 15 s ciascuno) elencandone i modelli: non spende token. Il guasto di un provider è nello stato (`errorCode`, `error`, `latencyMs`, `modelCount`), non un errore della chiamata.
- `ProviderService.TestCritique(in)` esegue il prompt del Reviewer su un testo, con gli stessi template, schema e validazione della pipeline, scegliendo ruolo, provider e modello. Niente è salvato né contato in `llm_usage`. Giudica il verdetto con la soglia predefinita di Auto-Refine. Timeout 120 s.

## Alternative considerate

- **SDK ufficiali dei provider:** dipendenze pesanti e un'astrazione in più sopra `Provider`; il flusso SSE e i parametri da adattare (ADR 0012) sono pochi.
- **Chiave Gemini nella query (`?key=`):** finisce nei log e nei messaggi d'errore. Si usa l'intestazione.
- **Solo cache implicita per Gemini:** non garantisce il riuso del prefisso stabile.
- **Structured output di Anthropic al posto del tool forzato:** richiede modelli e intestazioni specifici; il tool forzato funziona su tutta la famiglia Messages.

## Conseguenze

- Si possono assegnare ai ruoli modelli Anthropic e Gemini con la chiave nel keyring ([ADR 0006](0006-config-applicativa.md)). I preset della Model Matrix includono «Anthropic» e «Google Gemini».
- **Non verificato con provider reali.** Tutto è coperto da `httptest` con SSE finti (`client_anthropic_test.go`, `client_gemini_test.go`, `stream_integrity_test.go`). Una prova con chiavi vere si fa solo su richiesta dell'utente (vedi [verifica dell'MVP](../verifica-mvp.md#m6m8-da-verificare)).
- Il conteggio dei token costa una chiamata in più per generazione (senza token addebitati) con questi due provider.
- Una cache Gemini esplicita ha un costo di archiviazione per la sua durata; con TTL 600 s e una sola voce per prefisso è contenuto.
- Il consumo storico precedente alla migrazione 0002 non ha il provider: `UsageSummary` lo raggruppa con provider vuoto.
