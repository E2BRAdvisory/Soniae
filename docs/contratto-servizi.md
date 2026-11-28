# Contratto dei servizi Go per il frontend

Guida per chi sviluppa l'interfaccia (M4a): come chiamare i servizi Go dai binding TypeScript, che errori aspettarsi, quali eventi arrivano e quali regole rispettare. Il contratto è quello **implementato a fine M4**: ProjectService (M1, con `GetOpenProject`), ProviderService (M2), StudioService (M3, solo modalità Writer) e AppService (M4, finestre e uscita) sono reali.

I binding sono generati con `task gen` in `frontend/src/bindings/github.com/efremropelato/soniae/internal/` e non si modificano a mano. Per i tipi e la loro documentazione la fonte è `domain/models.ts` e `services/models.ts` in quella cartella; i commenti vengono dal codice Go.

Importazione tipica:

```ts
import * as ProjectService from "../bindings/github.com/efremropelato/soniae/internal/services/projectservice";
import { PipelineMode, SceneStatus } from "../bindings/github.com/efremropelato/soniae/internal/domain";
```

Ogni metodo restituisce una `CancellablePromise`. Il contesto Go (`ctx`) non compare tra i parametri.

## ProjectService

Tutti i metodi, salvo ciclo di vita, dialog, progetti recenti e `GetOpenProject`, richiedono un progetto aperto: altrimenti errore `no_project_open`. Sorgente: `internal/services/project_service.go`.

### Ciclo di vita e dialog

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `ChooseProjectToOpen` | nessuno | `string` | Dialog nativo di apertura, filtro `*.soniae`. `""` se l'utente annulla. |
| `ChooseProjectToCreate` | `suggestedName: string` | `string` | Dialog nativo di salvataggio. `""` se annullato. Aggiunge `.soniae` al nome suggerito se manca. |
| `CreateProject` | `path: string, title: string` | `ProjectMeta` | Crea e apre il file; aggiunge `.soniae` se manca; chiude il progetto precedente. La cartella deve esistere; il file non deve esistere. |
| `OpenProject` | `path: string` | `ProjectMeta` | Apre un `.soniae` esistente (con migrazione) e chiude il precedente. Se l'apertura fallisce, il progetto corrente resta aperto. |
| `CloseProject` | nessuno | `void` | Esegue il checkpoint e chiude. Idempotente. |
| `GetOpenProject` | nessuno | `OpenProjectInfo \| null` | Il progetto aperto, `{ path, title }`, oppure `null` se non ce n'è uno: non è un errore, a differenza di `GetProjectMeta`. Serve a ripristinare lo stato dopo un ricaricamento della WebView. |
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

## StudioService

Sorgente: `internal/services/studio_service.go`. Esegue la pipeline di una scena sul progetto aperto. In M3 è disponibile solo la modalità `writer`: il Writer genera il testo a partire dal contesto della scena (sezione «Flusso consigliato») e il risultato è una **nuova revisione** `writer_ai`, non attiva. La bozza e le revisioni dell'autore non vengono mai modificate. Tutti i metodi richiedono un progetto aperto (`no_project_open`).

Il servizio tiene **un engine per progetto**: i job spariscono alla chiusura o al cambio di progetto (all'uscita i job in corso sono annullati e attesi).

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `RunScenePipeline` | `sceneID: string, mode: PipelineMode` | `string` | Ritorna subito il `jobID`; il lavoro prosegue in una goroutine. `mode` vuoto o sconosciuto = `invalid_input`. Con `writer_review` e `auto_refine` risponde `mode_not_available`. Una scena con un job in corso: `scene_busy`. |
| `CancelJob` | `jobID: string` | `void` | `not_found` se il job è sconosciuto o dimenticato. Su un job già concluso non fa nulla. |
| `ListJobs` | nessuno | `JobInfo[] \| null` | I job in corso e gli ultimi 50 conclusi, dal più recente. |
| `GetJob` | `jobID: string` | `JobInfo` | `not_found` se il job è sconosciuto o dimenticato. |
| `AcceptMerge` | `sceneID, baseRevisionID, mergedMD: string` | `AcceptMergeResult` | Applica il testo scelto dall'autore ([ADR 0007](adr/0007-diff-merge.md)). |

`PipelineMode`: `writer`, `writer_review`, `auto_refine`.

`JobInfo`:

| Campo | Significato |
| --- | --- |
| `jobId`, `sceneId`, `mode` | Identificano il job. |
| `stage` | Fase corrente: `assembling`, `writing`, `completed`. |
| `status` | `running`, `completed`, `failed`, `canceled`. |
| `startedAt`, `finishedAt` | RFC 3339; `finishedAt` è `null` finché il job gira. |
| `snapshotRevisionId` | La snapshot `human` presa prima della generazione: è la base del diff e il `baseRevisionID` di `AcceptMerge`. Vuoto finché il job non l'ha creata. |
| `revisionId` | La revisione AI prodotta (non attiva). Vuoto finché non è salvata. |
| `model` | Il modello che ha generato la revisione. |
| `truncated` | `true` se il modello si è fermato per il limite di token di output: il testo è incompleto. |
| `errorCode` | Il codice (vedi «Errori») di un job `failed`; vuoto altrimenti. Un job annullato ha `status` `canceled`. |

`AcceptMergeResult`: `{ revision: Revision, draft: Draft }`, cioè la revisione `human` attiva (nuova, oppure quella esistente se il testo è identico) e la bozza che ora contiene il testo accettato. Il backend controlla due cose in una transazione: `baseRevisionID` deve essere ancora la revisione attiva della scena e la bozza deve essere ancora identica al contenuto di quella base. Altrimenti risponde `stale_base` e non cambia nulla.

### Flusso consigliato per M4c

1. Completare l'autosave in corso (`SaveDraft`) e bloccare la bozza nell'editor: il blocco è solo del frontend, il backend non lo impone (`SaveDraft` resta permesso durante il job).
2. `RunScenePipeline(sceneID, "writer")` restituisce il `jobID`.
3. Seguire gli eventi `soniae:pipeline:stage`, `soniae:writer:chunk` e `soniae:pipeline:error` ([Eventi push](#eventi-push-tr-04)) e mostrare il testo che arriva.
4. A `stage` `completed`, `GetJob(jobID)` dà `revisionId` e `snapshotRevisionId`. Caricare la revisione con `GetRevision(revisionId)` e mostrarla come «Proposta AI». Se `truncated` è `true`, avvisare l'autore.
5. Se l'autore accetta: `AcceptMerge(sceneID, snapshotRevisionId, testo)`. Il diff a blocchi arriva in M6: in M4c si accetta in blocco passando il testo AI come `mergedMD`. Con la risposta, sostituire la bozza e la `draftVersion` conservate con `draft`. Se scarta: non c'è nulla da annullare, la revisione AI resta nello storico.
6. Con `stale_base` la scena è cambiata dopo la snapshot: ricaricarla con `GetScene` e far rivedere all'autore.

Un job fallito o annullato non lascia revisioni AI (la snapshot `human` può esistere già: la prende `SnapshotScene`, senza duplicati se la bozza non è cambiata).

Attenzione ai tempi:

- Gli eventi di un job possono arrivare **prima** che `RunScenePipeline` restituisca il `jobID` (la goroutine parte subito). Associarli alla scena tramite `sceneId`, oppure bufferizzare gli eventi di `jobId` sconosciuti finché il `jobID` arriva.
- Quando arriva l'evento finale (`completed` o `error`) il job è già concluso: `GetJob` e un nuovo `RunScenePipeline` sulla stessa scena funzionano subito.

## AppService

Sorgente: `internal/services/app_service.go`. Operazioni a livello di finestra; la logica sta nello `Shell`, che non è un servizio Wails. Decisione in [ADR 0013](adr/0013-eventi-applicativi-menu-chiusura.md).

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `OpenModelMatrix` | nessuno | `void` | Apre la finestra Model Matrix (`/#/matrix`) o la porta in primo piano. Chiusa, la finestra è distrutta e la chiamata successiva la ricrea. |
| `FlushDone` | `token: string, saved: boolean` | `void` | Risposta a `soniae:app:flush`. `saved=true`: l'app può chiudersi. `saved=false`: l'uscita è annullata e l'app resta aperta. Un token sconosciuto o scaduto è ignorato. |
| `QuitWithoutSaving` | nessuno | `void` | Esce senza un nuovo flush: la scelta «Esci comunque» dopo un salvataggio fallito. Il progetto è comunque chiuso (checkpoint, job annullati). |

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
| `draft_conflict` | `SaveDraft` con `expectedVersion` diversa dalla `draftVersion` attuale. Anche dalla pipeline: la bozza è cambiata due volte mentre il job partiva (arriva come `soniae:pipeline:error`). |
| `scene_busy` | `RunScenePipeline` su una scena che ha già un job in corso. |
| `mode_not_available` | `RunScenePipeline` con `writer_review` o `auto_refine`: in M3 esiste solo `writer`. |
| `context_overflow` | Il system prompt, il beat e il testo attuale della scena non entrano nel budget del Writer, nemmeno dopo aver tolto il contesto opzionale ([ADR 0009](adr/0009-budget-token.md)). Si rileva prima di chiamare il provider: alzare la finestra di contesto nel profilo o accorciare il testo. Diverso da `context_length`, che è il rifiuto del provider. |
| `stale_base` | `AcceptMerge` con una base non più attiva o con la bozza cambiata dopo la snapshot. Ricaricare la scena. |
| `empty_response` | Il modello ha risposto senza testo. |
| `shutting_down` | L'app sta chiudendo e non accetta nuovi job. |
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

Un job annullato con `CancelJob` (o dalla chiusura del progetto) termina con `soniae:pipeline:error` con `code` `"canceled"`: va trattato come chiusura normale, senza avviso di errore. Un job terminato bene chiude con `soniae:pipeline:stage` a `completed`.

### Eventi applicativi (M4)

Dichiarati in `internal/services/events.go` e registrati come gli altri ([ADR 0011](adr/0011-contratto-eventi-tipizzato.md)). Le azioni del menu sono in `MENU_ACTIONS` di `frontend/src/lib/events.ts`.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:app:flush` | `AppFlushEvent` `{ token }` | L'app sta per chiudersi (chiusura della finestra principale, Cmd+Q, voce «Esci»). Salvare ciò che è in sospeso e rispondere con `AppService.FlushDone(token, saved)` **entro 3 s**: dopo, il backend considera il frontend assente e chiude. |
| `soniae:menu` | `MenuEvent` `{ action }` | Voce del menu nativo: `new_project`, `open_project`, `close_project`, `save_version`, `toggle_focus`. «Model Matrix» è gestita da Go e non arriva. |
| `soniae:config:changed` | `ConfigChangedEvent` `{}` | Dopo ogni modifica riuscita di provider, chiavi API o matrice dei ruoli. |
| `soniae:project:changed` | `ProjectChangedEvent` `{ open, path, title }` | Dopo creazione, apertura, chiusura del progetto e cambio di titolo. `path` e `title` sono vuoti se `open` è `false`. |

Regole d'uso:

- Risponde a `soniae:app:flush` **solo** la Main Studio Window, perché è l'unica con l'editor. La Model Matrix non ascolta né `flush` né `menu`: ascolta solo `soniae:config:changed`, per ricaricare provider e ruoli. Una sua risposta anticipata farebbe chiudere l'app prima del salvataggio della bozza.
- `saved=true` solo se bozza, beat e moduli sono davvero salvati. Se il salvataggio non riesce, risponde `saved=false` e mostra «Esci comunque» / «Annulla». Non aspettare l'autore: il backend dà solo 3 s (il frontend risponde da sé dopo 2,5 s).
- Senza un progetto aperto il backend non emette `soniae:app:flush`.
- Un'azione di menu che cambia progetto salva prima la bozza.

Avvio e ricaricamento della WebView: la Main Studio Window chiama `GetOpenProject` e, se c'è un progetto, `StudioService.ListJobs` per ricostruire i job in corso e le proposte completate non ancora risolte; senza progetto carica i recenti.
Stato attuale (M3): la pipeline emette `stage` (`assembling`, `writing`, `completed`), `chunk` ed eventualmente `error`. `iteration` vale sempre 0. `soniae:reviewer:report` e le fasi `reviewing` e `refining` non vengono ancora emessi. Gli eventi di un job possono arrivare prima che `RunScenePipeline` restituisca il `jobID` (vedi «StudioService»).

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
- `AcceptMerge` accetta un testo fuso ([ADR 0007](adr/0007-diff-merge.md)); il diff a blocchi nell'interfaccia non è ancora disponibile (M6).

### Dialog nativi e progetti recenti

- `ChooseProjectToOpen` e `ChooseProjectToCreate` restituiscono `""` se l'utente annulla: non è un errore, la UI deve semplicemente non fare nulla. Il percorso scelto si passa poi a `OpenProject` o `CreateProject`.
- Aprire o creare un progetto aggiunge una voce ai recenti (`recent.json`, in `os.UserConfigDir()/Soniae`) e cambiare il titolo la aggiorna. Alla schermata iniziale: `ListRecentProjects`, e per le voci con `exists: false` proporre `RemoveRecentProject`.
- Un solo progetto aperto alla volta: `OpenProject` e `CreateProject` chiudono il precedente. All'uscita dall'app il progetto viene chiuso con il checkpoint del WAL (`ServiceShutdown`); prima, l'handshake di chiusura chiede al frontend di salvare (vedi «Eventi applicativi»).
- Se il file è aperto da un altro processo, `OpenProject` risponde `project_locked`: spiegare che il progetto è già aperto.

### Segreti

Le chiavi API non passano mai da `ProjectService` né dal file `.soniae`. Solo `ProviderService.SetAPIKey` le riceve (e le scrive nel keyring di sistema). Non vanno registrate nei log, nello stato dell'app né negli eventi.
