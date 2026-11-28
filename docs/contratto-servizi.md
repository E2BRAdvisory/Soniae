# Contratto dei servizi Go per il frontend

Guida per chi sviluppa l'interfaccia (M4a): come chiamare i servizi Go dai binding TypeScript, che errori aspettarsi, quali eventi arrivano e quali regole rispettare. Il contratto è quello **implementato a fine M2**: ProjectService (M1) e ProviderService (M2) sono reali, StudioService è ancora uno stub (vedi sotto).

I binding sono generati con `task gen` in `frontend/src/bindings/github.com/efremropelato/soniae/internal/` e non si modificano a mano. Per i tipi e la loro documentazione la fonte è `domain/models.ts` e `services/models.ts` in quella cartella; i commenti vengono dal codice Go.

Importazione tipica:

```ts
import * as ProjectService from "../bindings/github.com/efremropelato/soniae/internal/services/projectservice";
import { PipelineMode, SceneStatus } from "../bindings/github.com/efremropelato/soniae/internal/domain";
```

Ogni metodo restituisce una `CancellablePromise`. Il contesto Go (`ctx`) non compare tra i parametri.

## ProjectService

Tutti i metodi, salvo ciclo di vita, dialog e progetti recenti, richiedono un progetto aperto: altrimenti errore `no_project_open`. Sorgente: `internal/services/project_service.go`.

### Ciclo di vita e dialog

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `ChooseProjectToOpen` | nessuno | `string` | Dialog nativo di apertura, filtro `*.soniae`. `""` se l'utente annulla. |
| `ChooseProjectToCreate` | `suggestedName: string` | `string` | Dialog nativo di salvataggio. `""` se annullato. Aggiunge `.soniae` al nome suggerito se manca. |
| `CreateProject` | `path: string, title: string` | `ProjectMeta` | Crea e apre il file; aggiunge `.soniae` se manca; chiude il progetto precedente. La cartella deve esistere; il file non deve esistere. |
| `OpenProject` | `path: string` | `ProjectMeta` | Apre un `.soniae` esistente (con migrazione) e chiude il precedente. Se l'apertura fallisce, il progetto corrente resta aperto. |
| `CloseProject` | nessuno | `void` | Esegue il checkpoint e chiude. Idempotente. |
| `SaveProjectCopy` | `path: string` | `void` | Copia consistente del progetto aperto (`VACUUM INTO`). La destinazione non deve esistere. |
| `ListRecentProjects` | nessuno | `RecentProject[] \| null` | Fino a 10, il più recente per primo. Non richiede un progetto aperto. |
| `RemoveRecentProject` | `path: string` | `void` | Rimuove la voce; un percorso non in elenco non è un errore. |

`RecentProject`: `{ path, title, openedAt: string, exists: boolean }`. `exists` è `false` se il file non c'è più: offrire di rimuovere la voce.

### Metadati e impostazioni

| Metodo | Parametri | Ritorno |
| --- | --- | --- |
| `GetProjectMeta` | nessuno | `ProjectMeta` |
| `UpdateProjectMeta` | `in: ProjectMeta` | `ProjectMeta` |
| `GetProjectSettings` | nessuno | `ProjectSettings` |
| `UpdateProjectSettings` | `in: ProjectSettings` | `ProjectSettings` |

`UpdateProjectMeta` rifiuta un titolo vuoto (`invalid_input`). `UpdateProjectSettings` valida gli intervalli (soglia 0-10, cicli 0-3) e risponde `invalid_input` se fuori range.

### Albero del manoscritto

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `GetTree` | nessuno | `TreeNode[] \| null` | Atti alla radice, con `children` annidati. |
| `CreateNode` | `in: CreateNodeInput` | `Node` | Aggiunge in coda ai fratelli. `parentId` è `null` per gli atti. |
| `UpdateNode` | `in: UpdateNodeInput` | `Node` | Campi `null` = invariati. `status` solo per le scene. |
| `MoveNode` | `in: MoveNodeInput` | `void` | Cambia genitore e/o posizione (`index` tra i nuovi fratelli, da 0). |
| `DeleteNode` | `id: string` | `void` | Elimina il nodo e il suo sottoalbero. |

Gerarchia: atti alla radice, capitoli negli atti, scene nei capitoli. Il passaggio di una scena a `approved` con `UpdateNode` crea anche una revisione dal testo corrente (vedi SnapshotScene).

### Scene e revisioni

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `GetScene` | `id: string` | `Scene` | Nodo, bozza (`Draft`) e `bibleIds`. |
| `SaveDraft` | `in: SaveDraftInput` | `Draft` | Autosave con concorrenza ottimistica. Vedi «Regole d'uso». |
| `SnapshotScene` | `sceneID: string` | `Revision` | «Salva versione»: la bozza diventa una revisione `human` attiva. |
| `ListRevisions` | `sceneID: string` | `RevisionSummary[] \| null` | Dalla più recente, senza contenuto. |
| `GetRevision` | `id: string` | `Revision` | Con `contentMd`. |

### Story Bible e ricerca

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `ListBible` | `category: string` | `BibleEntry[] \| null` | `""` = tutte; categoria sconosciuta = `invalid_input`. |
| `SaveBibleEntry` | `in: BibleEntryInput` | `BibleEntry` | `id` vuoto crea, valorizzato aggiorna. `details` deve essere un oggetto JSON. |
| `DeleteBibleEntry` | `id: string` | `void` | Rimuove anche i collegamenti alle scene. |
| `LinkBible` | `sceneID, bibleID: string, linked: boolean` | `void` | Collega o scollega una scheda a una scena (serve al context packer). |
| `Search` | `query: string, limit: number` | `SearchHit[] \| null` | Ricerca full-text su titoli e bozze. `limit` <= 0 vale 50; massimo 200. Query vuota: elenco vuoto. |

`SearchHit`: `{ sceneId, title, snippet }`; nello `snippet` i termini trovati sono tra `«` e `»`.

## ProviderService

Sorgente: `internal/services/provider_service.go`. Configurazione dei provider e matrice dei ruoli in `config.json`, chiavi nel keyring del sistema ([ADR 0006](adr/0006-config-applicativa.md)). Non esiste più alcun provider di esempio: al primo avvio `ListProviders` restituisce un elenco vuoto.

| Metodo | Parametri | Ritorno |
| --- | --- | --- |
| `ListProviders` | nessuno | `ProviderConfig[] \| null` |
| `SaveProvider` | `in: ProviderConfig` | `ProviderConfig` |
| `DeleteProvider` | `id: string` | `void` |
| `SetAPIKey` | `providerID: string, key: string` | `void` |
| `DiscoverModels` | `providerID: string` | `ModelInfo[] \| null` |
| `TestConnection` | `providerID: string, model: string` | `ConnectionTest` |
| `GetRoleMatrix` | nessuno | `RoleMatrix` |
| `SetRoleMatrix` | `m: RoleMatrix` | `RoleMatrix` |
| `GetConfigWarnings` | nessuno | `string[] \| null` |

- `SaveProvider`: `id` vuoto crea (l'ID lo genera il backend), valorizzato aggiorna (`not_found` se non esiste). `hasApiKey` in ingresso è ignorato. Nome, `kind` valido e `baseUrl` sono obbligatori; `baseUrl` deve essere un URL assoluto `http` o `https` senza credenziali, query o frammento (la barra finale è tolta). Si possono salvare anche provider `anthropic` e `gemini`, ma finché i driver non esistono (M7) `DiscoverModels` e `TestConnection` rispondono `unsupported_kind`.
- `SetAPIKey`: scrive la chiave nel keyring (spazi esterni tolti); una chiave vuota la rimuove. Provider inesistente: `not_found`. Keyring non disponibile: `keyring_unavailable`, senza alcun salvataggio in chiaro. Nel tipo `ProviderConfig` c'è solo `hasApiKey`: la chiave non torna mai al frontend e non va tenuta in uno store Zustand oltre l'invio.
- `DeleteProvider`: rimuove il provider e la sua chiave; i ruoli che lo usavano restano senza provider né modello. Se il keyring non è disponibile l'eliminazione riesce lo stesso (la chiave rimasta è solo registrata nel log).
- `DiscoverModels`: interroga l'endpoint (`/models`) con timeout di 20 s. `ModelInfo.contextWindow` è 0 quando la finestra non si può ricavare: l'autore la inserisce a mano ([ADR 0009](adr/0009-budget-token.md)).
- `TestConnection(providerID, model)`: invia una richiesta minima e misura il tempo al primo token, con timeout di 60 s. Con `model` vuoto usa il modello del primo ruolo assegnato al provider, poi il primo modello scoperto. Un guasto del provider **non** è un errore della promise: arriva in `ConnectionTest.Error` (testo per l'utente) con `ok: false`. La promise è rifiutata solo per input non valido, provider inesistente, tipo non supportato o keyring inutilizzabile.
- `SetRoleMatrix` forza il campo `role` di ogni profilo al suo slot (`writer`, `reviewer`, `summarizer`) e valida: provider esistente e modello non vuoto quando c'è un provider, `temperature` 0-2, `topP` 0-1, `maxOutputTokens` > 0, `contextWindow` e `reasoningBudget` non negativi, `reasoningEffort` valido. Altrimenti `invalid_input` (`not_found` per un provider sconosciuto).
- `GetConfigWarnings`: avvisi in italiano sulla configurazione caricata all'avvio. Oggi solo uno: il file era danneggiato ed è stato reimpostato, con il nome del backup `config.json.bad-<timestamp>`. Va chiamato all'avvio e l'elenco mostrato una volta.

### `RoleProfile.reasoningEffort`

Campo del profilo di ogni ruolo ([ADR 0012](adr/0012-reasoning-e-adattamento-parametri.md)). Valori: `""`, `none`, `minimal`, `low`, `medium`, `high`. `""` significa «predefinito del provider» e non invia nulla; se è vuoto si usa `reasoningBudget` per ricavare l'effort.

Suggerimento per la Model Matrix: un select con la voce «Predefinito del provider» (valore `""`) e gli altri cinque valori. Per i modelli locali con thinking (Ollama, LM Studio) consigliare `none`: senza, il ragionamento può consumare tutti i token e la generazione fallisce con `reasoning_exhausted`.

## StudioService (stub fino a M3)

Sorgente: `internal/services/studio_service.go`. Oggi emette eventi finti con un testo di esempio e **non scrive nulla** nel progetto: nessuna revisione, nessuna chiamata a un LLM.

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `RunScenePipeline` | `sceneID: string, mode: PipelineMode` | `string` | Ritorna subito il `jobID`; il lavoro prosegue in una goroutine. `mode` vuoto o sconosciuto = `invalid_input`. |
| `CancelJob` | `jobID: string` | `void` | `not_found` se il job non esiste o è già finito. |
| `ListJobs` | nessuno | `JobInfo[] \| null` | I job in corso, dal più vecchio. |

`PipelineMode`: `writer`, `writer_review`, `auto_refine` (nello stub tutte le modalità fanno lo stesso percorso: assembling, writing, completed).

## Errori

Un metodo che fallisce rifiuta la promise con un `RuntimeError` di `@wailsio/runtime`. Il dettaglio sta in `err.cause`, un oggetto `{ code, message }`. La UI decide in base a `code`, mai al testo di `message`.

```ts
function appError(err: unknown): { code: string; message: string } {
  const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
  return { code: cause?.code ?? "internal", message: cause?.message ?? "errore interno" };
}
```

I messaggi non contengono SQL né percorsi completi. Il messaggio di un errore `internal` è sempre `internal error`. I messaggi sono in inglese: la UI li traduce a partire dal codice. Sorgente: `internal/services/errors.go`.

| Codice | Quando avviene |
| --- | --- |
| `not_found` | Nodo, scena, revisione, scheda Bible, bozza, job o file di progetto inesistenti. |
| `invalid_input` | Argomenti malformati o fuori range: titolo vuoto, percorso vuoto o con `?`, tipo/stato/categoria sconosciuti, `details` non oggetto JSON, impostazioni fuori range, file di progetto già esistente alla creazione, destinazione della copia già esistente, file che non è un progetto Soniae, `status` su un atto o capitolo, collegare una Bible a un nodo che non è una scena. |
| `invalid_hierarchy` | Nodo in un genitore non valido (atto non alla radice, capitolo fuori da un atto, scena fuori da un capitolo) o spostamento sotto sé stesso o un proprio discendente. |
| `draft_conflict` | `SaveDraft` con `expectedVersion` diversa dalla `draftVersion` attuale. |
| `no_project_open` | Metodo di progetto senza progetto aperto. |
| `project_locked` | `OpenProject` su un file già aperto da un altro processo (lock esclusivo, ADR 0002). |
| `newer_schema` | Il file è stato creato da una versione più recente di Soniae. |
| `canceled` | Operazione annullata (contesto annullato o scaduto). Non è un errore da mostrare come guasto. |
| `auth` | Il provider ha rifiutato la chiave API (401/403). Se il keyring non è disponibile e la richiesta è partita senza chiave, il codice è `keyring_unavailable`. |
| `rate_limited` | Troppe richieste o quota esaurita (429). Se il provider indica l'attesa, `err.cause.retryAfterSeconds` è valorizzato (secondi); altrimenti manca. |
| `context_length` | Il prompt supera la finestra di contesto del modello. |
| `provider_bad_request` | Il provider ha rifiutato la richiesta (altri 4xx). Il messaggio include lo stato HTTP e il testo del provider, senza URL. |
| `provider_unavailable` | Il provider non risponde o risponde con un errore del server (5xx). |
| `invalid_json` | Il provider non ha restituito un JSON valido dove era richiesto (per esempio il report del Reviewer). |
| `role_not_configured` | Il ruolo non ha provider o modello assegnato nella matrice. |
| `unsupported_kind` | Provider `anthropic` o `gemini`: il driver non è ancora disponibile (M7). |
| `keyring_unavailable` | Il keyring di sistema non è utilizzabile (su Linux serve un Secret Service come gnome-keyring o KWallet). Non c'è fallback in chiaro. |
| `reasoning_exhausted` | Il modello ha speso tutti i token di output nel ragionamento senza produrre testo: alzare `maxOutputTokens` o impostare `reasoningEffort` a `none`. |
| `internal` | Qualsiasi altro errore, registrato nei log lato Go. |

## Eventi push (TR-04)

Dal backend verso React, con nomi e payload fissi (`internal/services/events.go`, ADR 0011). I nomi e i tipi vengono dai binding: usare gli helper di `frontend/src/lib/events.ts` (`EVENTS`, `onEvent`) invece di scrivere le stringhe a mano. `onEvent` restituisce la funzione di disiscrizione, da usare come cleanup di `useEffect`.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:pipeline:stage` | `PipelineStageEvent` `{ jobId, sceneId, stage, iteration }` | A ogni cambio di fase: `assembling`, `writing`, `reviewing`, `refining`, `completed`. |
| `soniae:writer:chunk` | `WriterChunkEvent` `{ jobId, sceneId, delta, reasoningDelta }` | Testo in streaming del Writer, a lotti ogni 25 ms (mai un evento per token). Accumulare `delta` per `jobId`. |
| `soniae:reviewer:report` | `ReviewerReportEvent` `{ jobId, sceneId, revisionId, report }` | Report strutturato del Reviewer. |
| `soniae:pipeline:error` | `PipelineErrorEvent` `{ jobId, sceneId, code, message }` | Fine anomala del job. Il messaggio non contiene mai chiavi o header di autenticazione. |

Un job annullato con `CancelJob` termina con `soniae:pipeline:error` con `code` `"canceled"`: va trattato come chiusura normale, senza avviso di errore. Un job terminato bene chiude con `soniae:pipeline:stage` a `completed`.

Stato attuale: lo stub di StudioService emette solo `stage` (`assembling`, `writing`, `completed`), `chunk` ed eventualmente `error` con codice `canceled`. `soniae:reviewer:report` e le fasi `reviewing` e `refining` non vengono ancora emessi.

## Note sul generatore di binding

- **Slice**: un `[]T` di Go diventa `T[] | null` in TypeScript, anche quando Go non restituisce mai `nil` (per esempio `children` di `TreeNode`, `reviewCriteria`). Normalizzare con `?? []` all'ingresso.
- **Enum**: ogni enum Go (`NodeType`, `SceneStatus`, `AuthorType`, `BibleCategory`, `PipelineMode`, `ProviderKind`, `Role`, `PipelineStage`) è un `enum` TypeScript con in più il membro `$zero = ""` (valore zero di Go). `$zero` non è un valore valido da inviare, tranne dove il significato è «nessuno» (per esempio `status` di atti e capitoli è `""`).
- **`TreeNode` appiattito**: l'embedding Go di `Node` non si vede in TypeScript. `TreeNode` ripete tutti i campi di `Node` e aggiunge `children`.
- **`details` come `RawMessage`**: `BibleEntry.details` e `BibleEntryInput.details` hanno tipo `json.RawMessage`, che il generatore traduce in `any`. Il valore arriva già come oggetto JS; va validato lato UI con un tipo proprio.
- **Timestamp come stringhe**: tutti i `time.Time` sono stringhe RFC 3339 in UTC. Si convertono con `new Date(s)`.
- **Puntatori e opzionali**: `string | null` indica un puntatore Go (`parentId`, `baseRevisionId`, i campi di `UpdateNodeInput`); `null` in un input significa «non modificare».
- **Chiavi in snake_case**: `ReviewReport` e i suoi elementi (`continuity_alerts`, `style_critiques`, `rewrite_instructions`, `bible_entry_id`) usano lo snake_case, perché i tag JSON sono lo schema a cui è vincolato il Reviewer. Gli altri tipi usano il camelCase.
- Dopo ogni modifica ai servizi Go: `task gen`. `task check-gen` (incluso in `task ci`) fallisce se i binding committati sono vecchi.

## Regole d'uso

### Autosave e conflitti

1. All'apertura di una scena, `GetScene` restituisce `draft.draftVersion`: il frontend lo conserva.
2. Dopo 3 s di inattività dell'editor, chiama `SaveDraft({ sceneId, contentMd, expectedVersion })` con quella versione.
3. La risposta è la `Draft` aggiornata: sostituire la versione conservata con `draftVersion` della risposta. Così ogni salvataggio successivo parte dalla versione giusta.
4. Non lanciare due `SaveDraft` in parallelo sulla stessa scena: serializzarli, aspettando la risposta prima del successivo.
5. Con `draft_conflict` la bozza nel progetto è cambiata dopo l'ultima lettura (per esempio da un'altra finestra). **Non sovrascrivere in silenzio**: ricaricare con `GetScene`, mostrare all'autore il testo locale e quello salvato e farlo scegliere. Il testo locale non va perso.
6. L'autosave scrive solo la bozza (`scene_drafts`), mai una revisione: non genera righe in `scene_revisions`.

### Salva versione e stati

- `SnapshotScene(sceneID)` è «Salva versione». Crea una revisione `human` dalla bozza e la rende attiva. Se la bozza è identica alla revisione attiva restituisce quella, senza crearne una nuova.
- Prima di salvare una versione, completare l'autosave in corso, altrimenti lo snapshot usa una bozza più vecchia.
- Portare una scena a `approved` con `UpdateNode` crea la revisione nella stessa transazione, senza duplicati.
- Le revisioni sono immutabili: l'interfaccia non ha un «modifica revisione».
- L'accettazione di un merge a blocchi dal diff non è ancora disponibile (M6).

### Dialog nativi e progetti recenti

- `ChooseProjectToOpen` e `ChooseProjectToCreate` restituiscono `""` se l'utente annulla: non è un errore, la UI deve semplicemente non fare nulla. Il percorso scelto si passa poi a `OpenProject` o `CreateProject`.
- Aprire o creare un progetto aggiunge una voce ai recenti (`recent.json`, in `os.UserConfigDir()/Soniae`) e cambiare il titolo la aggiorna. Alla schermata iniziale: `ListRecentProjects`, e per le voci con `exists: false` proporre `RemoveRecentProject`.
- Un solo progetto aperto alla volta: `OpenProject` e `CreateProject` chiudono il precedente. All'uscita dall'app il progetto viene chiuso con il checkpoint del WAL (`ServiceShutdown`).
- Se il file è aperto da un altro processo, `OpenProject` risponde `project_locked`: spiegare che il progetto è già aperto.

### Segreti

Le chiavi API non passano mai da `ProjectService` né dal file `.soniae`. Solo `ProviderService.SetAPIKey` le riceve (e le scrive nel keyring di sistema). Non vanno registrate nei log, nello stato dell'app né negli eventi.
