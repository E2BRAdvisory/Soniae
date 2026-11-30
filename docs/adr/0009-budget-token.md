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

## Emendamento M4e

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-30 |
| Requisiti interessati | FR-03.1 |
| Devia dalla specifica? | No: precisa FR-03.1 (schema `Context/Token-Budget.excalidraw`) |

Questo emendamento sostituisce l'ordine di taglio e il calcolo del budget della sezione «Decisione» sopra, una volta accettato. Fino ad allora vale il testo originale. Stimatore, famiglie di modelli, `context_overflow` prima del provider e misure restano invariati.

### Contesto

Il diagramma del budget dice che le schede taggate nella scena si mantengono intatte, che si riducono prima i riassunti dei capitoli più remoti e poi la coda della scena N-1 da 800 a 300 token, e che l'output ha una riserva. Il codice attuale (`internal/engine/context_packer.go`) taglia invece prima i paragrafi vecchi, poi i riassunti, poi le schede, poi l'ultimo paragrafo, e non riserva niente all'output quando `MaxOutputTokens` vale 0.

### Decisione

- **Riserva per l'output:** `MaxOutputTokens`; se vale 0, il 25% della finestra (`OutputReservePercent = 25`). La riserva vale solo per il calcolo del budget: non si invia al provider come limite.
- **Non si tagliano mai:** i system prompt (di Soniae e del profilo), il beat con il testo attuale della scena, tutte le schede taggate e la riserva di output. Sparisce l'ordine di taglio delle schede (`cutBible`, `bibleCutOrder`).
- **Ordine di taglio**, ogni volta dall'elemento meno importante:
  1. riassunti dei capitoli, dal più remoto;
  2. coda N-1 ridotta da 800 a 300 token (`TailMaxTokens = 800`, `TailMinTokens = 300`; esclusione `previous_tail_reduced`);
  3. coda tolta del tutto;
  4. `context_overflow`, con i token occupati dalle schede.
- **Coda N-1:** gli ultimi `ContextParagraphs` paragrafi, costruiti dalla fine entro 800 token. Se un solo paragrafo supera il tetto, se ne tiene la parte finale, tagliata a un confine di parola.
- **Quote diagnostiche** in `PackReport.Sections` (insieme a `OutputReserveTokens` e `TailTokens`): system e stile 10%, schede 20%, riassunti 25%, coda 15%, beat 5%, output 25%. Sono tetti elastici di riferimento: non vincolano il taglio.

### Alternative considerate

- Tagliare le schede per ultime, come oggi: l'autore le ha taggate apposta, e perderle fa ricomparire le contraddizioni che il Reviewer dovrebbe cercare.
- Percentuali rigide per sezione: sprecano spazio con finestre piccole.
- Passare la riserva al provider come `max_tokens`: cambierebbe il comportamento dei driver per i profili con `MaxOutputTokens` a 0.

### Conseguenze

- Con schede lunghe e finestra piccola si arriva a `context_overflow` prima di toccare le schede. Il suggerimento in UI diventa: scollegare schede, ridurre l'output o aumentare la finestra.
- Il testo d'aiuto di `ContextParagraphs` dice «al massimo N paragrafi, entro ~800 token».
- Con finestra a 0 (8192) la riserva di 2048 token riduce il prompt rispetto a oggi.
- Da confermare: la coda si toglie del tutto prima di `context_overflow`.
