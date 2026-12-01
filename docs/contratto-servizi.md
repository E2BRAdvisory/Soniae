# Contratto dei servizi Go per il frontend

Guida per chi sviluppa l'interfaccia (M4a): come chiamare i servizi Go dai binding TypeScript, che errori aspettarsi, quali eventi arrivano e quali regole rispettare. Il contratto è quello **implementato a fine M10**: ProjectService (M1, con `GetOpenProject`; M9 `ExportManuscript` e `ChooseExportPath`), ProviderService (M2; M7 `CheckProviders` e `TestCritique`, driver Anthropic e Gemini), StudioService (M3 Writer; M5 Reviewer, Auto-Refine, Summarizer, `ApproveScene`; M6 `RestoreRevision`; M7 consumo) e AppService (M4 finestre e uscita; M8 preferenze dell'interfaccia) sono reali.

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
| `ChooseExportPath` | `format: string, suggestedName: string` | `string` | Dialog nativo di salvataggio per l'export, con un solo filtro sull'estensione del formato (`md`, `docx` o `epub`; altro: `invalid_input`). Il nome suggerito vuoto vale `Manoscritto`; l'estensione è aggiunta se manca. `""` se annullato. |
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
| `ListRevisions` | `sceneID: string` | `RevisionSummary[] \| null` | Dalla più recente, senza contenuto. `score` (numero o `null`) è il punteggio dell'ultimo report del Reviewer di quella revisione; `null` se non è mai stata giudicata. |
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

### Export ([ADR 0010](adr/0010-export.md))

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `ExportManuscript` | `in: ExportInput` | `ExportResult` | Compila il manoscritto del progetto aperto e lo scrive in `in.path` come Markdown, DOCX o EPUB 3. |

`ExportInput`: `{ format, path, statuses, includeSceneTitles, includeActTitles, subtitle, author, overwrite }`.

- `format`: `md`, `docx` o `epub`; altro è `invalid_input`.
- `path`: percorso assoluto del file. L'estensione del formato è **sempre** aggiunta se manca, quindi la destinazione non può mai essere il file `.soniae` aperto. Percorso vuoto, relativo, con cartella inesistente o che è una cartella: `invalid_input`.
- `overwrite`: `false` di default. Se la destinazione esiste e `overwrite` è `false`, l'errore è `file_exists` e il file non è toccato; con `true` il file è sostituito e ne mantiene i permessi.
- `statuses`: stati delle scene da includere (`draft`, `in_review`, `needs_revision`, `approved`); vuoto = tutte. Uno stato sconosciuto è `invalid_input`.
- `includeSceneTitles`, `includeActTitles`: stampano i titoli delle scene e degli atti (gli atti diventano «parti»). Senza titoli di scena le scene di un capitolo sono separate da `* * *` in tutti e tre i formati.
- `subtitle`, `author`: facoltativi, per il frontespizio. Il progetto non ha questi campi, per questo stanno nell'input. La lingua del documento è fissa, `it`.

`ExportResult`: `{ path, bytes, scenes, chapters, words }`; `path` è il file scritto, con l'estensione aggiunta.

Regole:

- Il testo di ogni scena è la **bozza di lavoro** (`scene_drafts`), cioè quello che l'editor mostra, non la revisione attiva. Il frontend completa l'autosave prima di chiamare il metodo (`useSceneStore.flush()`) e, se non riesce, non esporta.
- Sono saltate le scene senza testo e i capitoli rimasti senza scene. Se non resta nessuna scena: `nothing_to_export`.
- La scrittura è atomica: file temporaneo nella stessa cartella, `sync`, poi rinomina. In caso di errore un file già esistente non viene toccato. Un guasto di scrittura è `io_error`.
- La compilazione avviene sotto il lock di lettura del progetto, la scrittura fuori: un disco lento non blocca la chiusura del progetto.
- Il dialog nativo non esiste in modalità server: il campo del percorso dell'interfaccia resta sempre editabile.
- La scorciatoia Cmd/Ctrl+Maiusc+E apre il dialog «Esporta manoscritto». È solo del frontend (`useGlobalShortcuts`): non c'è una voce del menu nativo né un evento `soniae:menu`.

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
| `CheckProviders` | nessuno | `ProviderStatus[] \| null` |
| `TestCritique` | `in: CritiqueTestInput` | `CritiqueTestResult` |

- `SaveProvider`: `id` vuoto crea (l'ID lo genera il backend), valorizzato aggiorna (`not_found` se non esiste). `hasApiKey` in ingresso è ignorato. Nome, `kind` valido e `baseUrl` sono obbligatori; `baseUrl` deve essere un URL assoluto `http` o `https` senza credenziali, query o frammento (la barra finale è tolta). Si possono salvare anche provider `anthropic` e `gemini`: dal M7 `DiscoverModels` e `TestConnection` funzionano come per gli altri ([ADR 0018](adr/0018-driver-anthropic-gemini-cache-consumo.md)).- `SetAPIKey`: scrive la chiave nel keyring (spazi esterni tolti); una chiave vuota la rimuove. Provider inesistente: `not_found`. Keyring non disponibile: `keyring_unavailable`, senza alcun salvataggio in chiaro. Nel tipo `ProviderConfig` c'è solo `hasApiKey`: la chiave non torna mai al frontend e non va tenuta in uno store Zustand oltre l'invio.
- `DeleteProvider`: rimuove il provider e la sua chiave; i ruoli che lo usavano restano senza provider né modello. Se il keyring non è disponibile l'eliminazione riesce lo stesso (la chiave rimasta è solo registrata nel log).
- `DiscoverModels`: interroga l'endpoint (`/models`) con timeout di 20 s. `ModelInfo.contextWindow` è 0 quando la finestra non si può ricavare: l'autore la inserisce a mano ([ADR 0009](adr/0009-budget-token.md)).
- `TestConnection(providerID, model)`: invia una richiesta minima e misura il tempo al primo token, con timeout di 60 s. Con `model` vuoto usa il modello del primo ruolo assegnato al provider, poi il primo modello scoperto. Un guasto del provider **non** è un errore della promise: arriva in `ConnectionTest.Error` (testo per l'utente) con `ok: false`. La promise è rifiutata solo per input non valido, provider inesistente, tipo non supportato o keyring inutilizzabile.
- `SetRoleMatrix` forza il campo `role` di ogni profilo al suo slot (`writer`, `reviewer`, `summarizer`) e valida: provider esistente e modello non vuoto quando c'è un provider, `temperature` 0-2, `topP` 0-1, `maxOutputTokens` > 0, `contextWindow` e `reasoningBudget` non negativi, `reasoningEffort` valido. Altrimenti `invalid_input` (`not_found` per un provider sconosciuto).
- `GetConfigWarnings`: avvisi in italiano sulla configurazione caricata all'avvio. Oggi solo uno: il file era danneggiato ed è stato reimpostato, con il nome del backup `config.json.bad-<timestamp>`. Va chiamato all'avvio e l'elenco mostrato una volta.
- `CheckProviders`: controlla in parallelo tutti i provider configurati elencandone i modelli (al massimo 4 alla volta, 15 s ciascuno): non spende token. Restituisce uno `ProviderStatus` per provider, nell'ordine della configurazione: `{ providerId, ok, latencyMs, modelCount, errorCode, error, checkedAt }`. Un guasto è nello stato (`errorCode` è un codice della sezione «Errori»), non un errore della promise.
- `TestCritique`: prova il prompt del Reviewer su un testo, senza progetto né scena. `CritiqueTestInput`: `{ text, beat, role, providerId, model }` (`text` obbligatorio; `role` vuoto vale `reviewer`; `providerId` e `model` sostituiscono quelli del profilo, e un provider diverso richiede `model`). Usa gli stessi template, schema e validazione della pipeline e giudica con la soglia predefinita di Auto-Refine. Risultato `CritiqueTestResult`: `{ report, usage, latencyMs, rawJson }`. Timeout 120 s. Non salva nulla e non conta in `llm_usage`. Un report non valido è `review_invalid_json`; ruolo senza provider o modello, `role_not_configured`.

### `RoleProfile.reasoningEffort`

Campo del profilo di ogni ruolo ([ADR 0012](adr/0012-reasoning-e-adattamento-parametri.md)). Valori: `""`, `none`, `minimal`, `low`, `medium`, `high`. `""` significa «predefinito del provider» e non invia nulla; se è vuoto si usa `reasoningBudget` per ricavare l'effort.

Suggerimento per la Model Matrix: un select con la voce «Predefinito del provider» (valore `""`) e gli altri cinque valori. Per i modelli locali con thinking (Ollama, LM Studio) consigliare `none`: senza, il ragionamento può consumare tutti i token e la generazione fallisce con `reasoning_exhausted`. Per Anthropic e Gemini il profilo vale anche come budget in token: vedi la sezione finale di [ADR 0012](adr/0012-reasoning-e-adattamento-parametri.md#driver-anthropic-e-gemini-m7). Per Anthropic e Gemini il profilo vale anche come budget in token: vedi la sezione finale di [ADR 0012](adr/0012-reasoning-e-adattamento-parametri.md#driver-anthropic-e-gemini-m7).

## StudioService

Sorgente: `internal/services/studio_service.go`. Esegue la pipeline di una scena sul progetto aperto. Il Writer genera il testo a partire dal contesto della scena (sezione «Flusso consigliato») e il risultato è una **nuova revisione** `writer_ai`, non attiva; nelle modalità con Reviewer ogni passo di riscrittura è una revisione `refine_ai` non attiva. La bozza e le revisioni dell'autore non vengono mai modificate. Tutti i metodi richiedono un progetto aperto (`no_project_open`).

Il servizio tiene **un engine per progetto**: i job spariscono alla chiusura o al cambio di progetto (all'uscita i job in corso sono annullati e attesi).

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `RunScenePipeline` | `sceneID: string, mode: PipelineMode` | `string` | Ritorna subito il `jobID`; il lavoro prosegue in una goroutine. `mode` vuoto, sconosciuto o `summarize` = `invalid_input`. Con `writer_review` e `auto_refine` il ruolo Reviewer deve essere configurato (`role_not_configured`, prima che il Writer spenda token). Una scena con un job in corso: `scene_busy`. |
| `CancelJob` | `jobID: string` | `void` | `not_found` se il job è sconosciuto o dimenticato. Su un job già concluso non fa nulla. |
| `ListJobs` | nessuno | `JobInfo[] \| null` | I job in corso e gli ultimi 50 conclusi, dal più recente. |
| `GetJob` | `jobID: string` | `JobInfo` | `not_found` se il job è sconosciuto o dimenticato. |
| `AcceptMerge` | `sceneID, baseRevisionID, mergedMD: string` | `AcceptMergeResult` | Applica il testo scelto dall'autore ([ADR 0007](adr/0007-diff-merge.md)). |
| `RestoreRevision` | `sceneID, revisionID, expectedActiveID: string` | `AcceptMergeResult` | Ripristina una revisione vecchia come nuova revisione `human` attiva; vedi «`RestoreRevision`». |
| `ApproveScene` | `sceneID, revisionID: string` | `ApproveSceneResult` | Approva la scena e avvia il Summarizer ([ADR 0016](adr/0016-approve-scene-e-summarizer.md)); vedi «`ApproveScene`». |
| `ListRevisionReviews` | `sceneID: string` | `RevisionReview[] \| null` | I report del Reviewer salvati per le revisioni della scena, dal più recente. `not_found` se la scena non esiste. |
| `UsageSummary` | `sinceISO: string` | `UsageTotals[] \| null` | Il consumo di token del progetto aperto, per ruolo, provider e modello, per le chiamate dal momento `sinceISO` (RFC 3339; `""` = tutte). Un valore non RFC 3339 è `invalid_input`. |
| `RecentUsage` | `limit: number` | `UsageEntry[] \| null` | Le ultime chiamate, dalla più recente. `limit` ≤ 0 vale 50; massimo 500. |

`PipelineMode`:

- `writer`: solo il Writer.
- `writer_review`: il Writer, poi un giudizio del Reviewer sul testo prodotto.
- `auto_refine`: come `writer_review`, ma se `score` è sotto `refineThreshold` il Writer riscrive con le direttive del Reviewer, al massimo `refineMaxLoops` volte (tetto 3), e a ogni giro il Reviewer rigiudica.
- `summarize`: è la modalità dei job che `ApproveScene` avvia. Compare in `JobInfo.mode`, ma non è accettata da `RunScenePipeline`.

`JobInfo`:

| Campo | Significato |
| --- | --- |
| `jobId`, `sceneId`, `mode` | Identificano il job. |
| `stage` | Fase corrente: `assembling`, `writing`, `reviewing`, `refining`, `completed`. Vedi «Sequenza delle fasi». |
| `iteration` | Il giro di Auto-Refine raggiunto: 0 per la prima bozza, poi 1, 2, 3. Sempre 0 in `writer` e `writer_review`. |
| `status` | `running`, `completed`, `failed`, `canceled`. |
| `startedAt`, `finishedAt` | RFC 3339; `finishedAt` è `null` finché il job gira. |
| `snapshotRevisionId` | La snapshot `human` presa prima della generazione: è la base del diff e il `baseRevisionID` di `AcceptMerge`. Vuoto finché il job non l'ha creata. |
| `revisionId` | La revisione AI prodotta (non attiva). Vuoto finché non è salvata. |
| `partial` | `true` se `revisionId` è il testo incompleto di un job annullato o interrotto a metà stream (vedi «Revisione parziale»). `false` per una revisione completa. |
| `model` | Il modello che ha generato la revisione. |
| `truncated` | `true` se il modello si è fermato per il limite di token di output: il testo è incompleto. |
| `errorCode` | Il codice (vedi «Errori») di un job `failed`; vuoto altrimenti. Un job annullato ha `status` `canceled`. |
| `facts` | I fatti che il Summarizer ha estratto dalla scena approvata (solo nei job `summarize`; `[]` altrimenti). Vedi «`ApproveScene`». |

`AcceptMergeResult`: `{ revision: Revision, draft: Draft }`, cioè la revisione `human` attiva (nuova, oppure quella esistente se il testo è identico) e la bozza che ora contiene il testo accettato. Il backend controlla due cose in una transazione: `baseRevisionID` deve essere ancora la revisione attiva della scena e la bozza deve essere ancora identica al contenuto di quella base. Altrimenti risponde `stale_base` e non cambia nulla.

### Flusso consigliato per M4c e M6

È il flusso del modo `writer`. Per `writer_review` e `auto_refine` cambia solo il passo 3: seguire anche `soniae:reviewer:report` e le fasi di «Sequenza delle fasi». A `completed` le proposte sono una o più revisioni non attive (`revisionId` indica l'ultima; `ListRevisionReviews` dà i report).

1. Completare l'autosave in corso (`SaveDraft`) e bloccare la bozza nell'editor: il blocco è solo del frontend, il backend non lo impone (`SaveDraft` resta permesso durante il job).
2. `RunScenePipeline(sceneID, "writer")` restituisce il `jobID`.
3. Seguire gli eventi `soniae:pipeline:stage`, `soniae:writer:chunk` e `soniae:pipeline:error` ([Eventi push](#eventi-push-tr-04)) e mostrare il testo che arriva.
4. A `stage` `completed`, `GetJob(jobID)` dà `revisionId` e `snapshotRevisionId`. Caricare la revisione con `GetRevision(revisionId)` e mostrarla come «Proposta AI». Se `truncated` è `true`, avvisare l'autore.
5. Se l'autore accetta: `AcceptMerge(sceneID, snapshotRevisionId, testo)`. Con «Accetta proposta» `testo` è l'intera proposta; con il diff a blocchi (dalla M6, «Applica selezione») è il testo fuso con i blocchi scelti dall'autore ([ADR 0007](adr/0007-diff-merge.md)). Con la risposta, sostituire la bozza e la `draftVersion` conservate con `draft`. Se scarta: non c'è nulla da annullare, la revisione AI resta nello storico.
6. Con `stale_base` la scena è cambiata dopo la snapshot: ricaricarla con `GetScene` e far rivedere all'autore.

### `RestoreRevision` ([ADR 0007](adr/0007-diff-merge.md))

`RestoreRevision(sceneID, revisionID, expectedActiveID)` riporta come testo corrente il contenuto di una revisione vecchia, senza riscrivere la storia: lo aggiunge come **nuova** revisione `human` attiva (nessuna riga nuova se è identico all'attiva), la bozza prende lo stesso testo e la ricerca si aggiorna. Risponde con `AcceptMergeResult` `{ revision, draft }`: sostituire la bozza e la `draftVersion` conservate.

- `expectedActiveID` è la revisione attiva che l'interfaccia mostrava (`""` se la scena non ne ha). Se è cambiata: `stale_base`, niente cambia.
- Se la bozza è diversa dalla revisione attiva (testo autosalvato e mai salvato come versione), viene prima salvata come revisione `human` attiva, nella stessa transazione, così il testo corrente resta nella cronologia; poi si aggiunge il ripristino. Non è un errore.
- Sulla scena gira un job: `scene_busy`. Revisione di un'altra scena: `invalid_input`; revisione inesistente: `not_found`.

### Revisione parziale ([ADR 0015](adr/0015-macchina-stati-scena-partial-draft.md))

Se il job è annullato con `CancelJob` o lo stream fallisce a metà, e il Writer aveva già prodotto del testo, quel testo è salvato come revisione `writer_ai` **non attiva**: `JobInfo.revisionId` la indica e `JobInfo.partial` è `true`. Il job resta `canceled` o `failed` (con `errorCode`); il segno «parziale» esiste solo in `JobInfo`, in memoria, e non ha una colonna nel progetto.

- Se non era arrivato testo, non si salva niente: `revisionId` è vuoto e `partial` è `false`.
- Se la scena è stata eliminata nel frattempo, il testo parziale è scartato.
- La UI lo mostra come proposta («Accetta proposta parziale» o «Scarta»): `GetRevision(revisionId)` per il testo e `AcceptMerge(sceneID, snapshotRevisionId, testo)` per accettarlo, come per una proposta completa. `ListJobs` permette di ripristinarla dopo un ricaricamento.
- Il testo parziale non sovrascrive mai la bozza: resta comunque nella cronologia delle revisioni.

Un job fallito o annullato **senza** testo non lascia revisioni AI (la snapshot `human` può esistere già: la prende `SnapshotScene`, senza duplicati se la bozza non è cambiata).

### Sequenza delle fasi

| Modo | Eventi `soniae:pipeline:stage` (`stage`, `iteration`) |
| --- | --- |
| `writer` | `assembling` 0, `writing` 0, `completed` |
| `writer_review` | `assembling` 0, `writing` 0, `reviewing` 0, `completed` |
| `auto_refine` | `assembling` 0, `writing` 0, `reviewing` 0, poi per ogni giro `refining` n, `reviewing` n (n = 1…`refineMaxLoops`), infine `completed` |
| `summarize` | `assembling` 0, `completed` |

Dopo ogni `reviewing` arriva `soniae:reviewer:report` con il report di quel giro. Il giro successivo parte solo se `score` è sotto `refineThreshold` e il numero di giri è sotto `refineMaxLoops`. In `writing` e `refining` arrivano i `soniae:writer:chunk`; in `reviewing` no, perché il Reviewer risponde con JSON. Ogni fase `refining` riscrive il testo da capo: chi accumula i `delta` deve **azzerare il buffer** a ogni `refining`, perché i chunk successivi sono la nuova proposta (la precedente resta come revisione).

Il backend porta lo stato della scena da solo ([ADR 0015](adr/0015-macchina-stati-scena-partial-draft.md)): `in_review` all'inizio del primo `reviewing`, `needs_revision` a fine job se è stata prodotta una revisione, anche se il job fallisce o è annullato. Dopo gli eventi `stage` conviene ricaricare l'albero.

Il report di ogni giro è legato alla revisione che ha giudicato: `ListRevisionReviews` lo restituisce dopo un ricaricamento. Se il Reviewer fallisce (`review_invalid_json` e simili), la revisione del Writer resta salvata, come proposta senza report.

### `ApproveScene` ([ADR 0016](adr/0016-approve-scene-e-summarizer.md))

`ApproveScene(sceneID, revisionID)` approva la scena: lo stato diventa `approved`, il testo si congela come revisione `human` attiva (senza duplicati, ADR 0004) e parte in background un job Summarizer. Risponde subito con `ApproveSceneResult`: `{ node, revision, summaryJobId }`.

- `revisionID` è la revisione attiva che l'interfaccia mostrava (`""` se la scena non ne ha). Se nel frattempo è cambiata: `stale_base`, niente cambia. Se sulla scena gira un job: `scene_busy`. Scena inesistente: `not_found`.
- Il job `summarize` ha solo la fase `assembling` e finisce con `soniae:pipeline:stage` `completed` o con `soniae:pipeline:error`. Si può annullare con `CancelJob(summaryJobId)`.
- Scrive il riassunto della scena e rigenera quello del capitolo ([ADR 0008](adr/0008-rolling-summary.md)). I `facts` arrivano solo in `GetJob(summaryJobId).facts`: non sono salvati nel progetto né finiscono nella Story Bible.
- L'approvazione **non dipende** dal Summarizer: se il job fallisce (`summary_invalid_json`, `context_overflow`, `role_not_configured`, errori del provider) la scena resta `approved`, senza riassunto.
- Una scena che esce da `approved` (anche per una nuova generazione) perde il riassunto suo e del capitolo.
- `UpdateNode` con `status` `approved` esiste ancora e crea la snapshot, ma non avvia il Summarizer.

### `ListRevisionReviews`

Restituisce `RevisionReview[]`: `{ id, revisionId, jobId, score, report, createdAt }`, dal più recente. Una revisione può avere più report (uno per job). I report si salvano in `revision_reviews` e non modificano mai la revisione.

Attenzione ai tempi:

- Gli eventi di un job possono arrivare **prima** che `RunScenePipeline` restituisca il `jobID` (la goroutine parte subito). Associarli alla scena tramite `sceneId`, oppure bufferizzare gli eventi di `jobId` sconosciuti finché il `jobID` arriva.
- Quando arriva l'evento finale (`completed` o `error`) il job è già concluso: `GetJob` e un nuovo `RunScenePipeline` sulla stessa scena funzionano subito.

## `ReviewReport`

È il payload `report` di `soniae:reviewer:report` e lo schema JSON a cui è vincolato il Reviewer ([ADR 0014](adr/0014-estensione-review-report.md), proposta). Tipo Go `domain.ReviewReport` (`internal/domain/review.go`), schema in `internal/engine/review_schema.json`. Il Reviewer è attivo dalla M5 nei modi `writer_review` e `auto_refine`. Tutti i campi sono obbligatori, senza proprietà aggiuntive.

| Campo | Tipo | Significato |
| --- | --- | --- |
| `score` | numero 1-10 | Punteggio complessivo (`overall_score` nel diagramma `Review-Schema`). Lo usa l'Auto-Refine. |
| `verdict` | `pass` \| `needs_refine` | Il motore lo ricalcola dal punteggio e dalla soglia: il valore del modello è solo indicativo. |
| `executive_summary` | testo | Sintesi del giudizio. |
| `sub_scores` | `{ pacing, dialogue, consistency, show_dont_tell }` | Quattro punteggi 1-10, fissi. I criteri pesati delle impostazioni del progetto restano la rubrica testuale. |
| `continuity_alerts[]` | `{ severity, bible_entry_id, quote_excerpt, conflict_reason }` | `severity`: `high` o `medium`. `bible_entry_id` è la scheda contraddetta, vuoto se non identificabile. |
| `style_critiques[]` | `{ category, quote_excerpt, suggestion }` | `category`: `repetition`, `passive`, `pacing`, `show_dont_tell`, `dialogue`. |
| `rewrite_instructions[]` | testo[] | Direttive per il Writer in Auto-Refine. |

`ReviewReport.Validate()` controlla intervalli ed enum e rifiuta con `invalid_input`. I `quote_excerpt` servono a evidenziare il passo nel testo. Il motore ricalcola `verdict` (`pass` se `score` >= `refineThreshold`) e svuota un `bible_entry_id` che non appartiene alle schede collegate alla scena.

## AppService

Sorgente: `internal/services/app_service.go`. Operazioni a livello di finestra; la logica sta nello `Shell`, che non è un servizio Wails. Decisione in [ADR 0013](adr/0013-eventi-applicativi-menu-chiusura.md).

| Metodo | Parametri | Ritorno | Note |
| --- | --- | --- | --- |
| `OpenModelMatrix` | nessuno | `void` | Apre la finestra Model Matrix (`/#/matrix`) o la porta in primo piano. Chiusa, la finestra è distrutta e la chiamata successiva la ricrea. |
| `FlushDone` | `token: string, saved: boolean` | `void` | Risposta a `soniae:app:flush`. `saved=true`: l'app può chiudersi. `saved=false`: l'uscita è annullata e l'app resta aperta. Un token sconosciuto o scaduto è ignorato. |
| `QuitWithoutSaving` | nessuno | `void` | Esce senza un nuovo flush: la scelta «Esci comunque» dopo un salvataggio fallito. Il progetto è comunque chiuso (checkpoint, job annullati). |
| `GetUIPrefs` | nessuno | `UIPrefs` | Le preferenze dell'interfaccia (`{ theme, editorFontSize, editorWidth, typewriter }`); i default se non salvate ([ADR 0006](adr/0006-config-applicativa.md)). |
| `SetUIPrefs` | `p: UIPrefs` | `void` | Valida (`theme` `system`, `light` o `dark`; `editorFontSize` 14–24; `editorWidth` 600–1000; altrimenti `invalid_input`), salva in `config.json` ed emette `soniae:ui:prefs` a tutte le finestre. |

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
| `invalid_input` | Argomenti malformati o fuori range: titolo vuoto, percorso vuoto o con `?` (per l'export anche relativo o in una cartella inesistente), formato di export sconosciuto, tipo/stato/categoria sconosciuti, `details` non oggetto JSON, impostazioni fuori range, file di progetto già esistente alla creazione, destinazione della copia già esistente, file che non è un progetto Soniae, `status` su un atto o capitolo, collegare una Bible a un nodo che non è una scena. |
| `invalid_hierarchy` | Nodo in un genitore non valido (atto non alla radice, capitolo fuori da un atto, scena fuori da un capitolo) o spostamento sotto sé stesso o un proprio discendente. |
| `draft_conflict` | `SaveDraft` con `expectedVersion` diversa dalla `draftVersion` attuale. Anche dalla pipeline: la bozza è cambiata due volte mentre il job partiva (arriva come `soniae:pipeline:error`). |
| `scene_busy` | `RunScenePipeline`, `ApproveScene` o `RestoreRevision` su una scena che ha già un job in corso. |
| `mode_not_available` | Codice riservato: dalla M5 ogni modo valido parte, quindi non viene più restituito. |
| `context_overflow` | Per il Writer: il system prompt, il beat, il testo attuale e **tutte le schede della Story Bible collegate** alla scena non entrano nel budget del Writer, nemmeno dopo aver tolto riassunti e coda della scena precedente ([ADR 0009](adr/0009-budget-token.md)). Le schede non si tagliano mai. Si rileva prima di chiamare il provider; il messaggio riporta i token occupati dalle schede. Rimedi: scollegare schede, ridurre `maxOutputTokens` (la riserva di output è `maxOutputTokens`, o il 25% della finestra se vale 0) o alzare la finestra di contesto. Reviewer e Summarizer non tagliano mai il prompt: se testo, schede e rubrica non entrano nella finestra del loro modello, lo stesso codice arriva prima della chiamata al provider. Diverso da `context_length`, che è il rifiuto del provider. |
| `stale_base` | `AcceptMerge` con una base non più attiva o con la bozza cambiata dopo la snapshot; `ApproveScene` e `RestoreRevision` con un id che non è più la revisione attiva. Ricaricare la scena. |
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
| `invalid_json` | Il provider non ha restituito un JSON valido dove era richiesto, fuori da Reviewer e Summarizer (che hanno i codici seguenti). |
| `review_invalid_json` | Il Reviewer non ha restituito un report valido nemmeno dopo un secondo tentativo. Per una risposta non JSON il driver ritenta una volta (al massimo 2 chiamate); per un JSON che non supera lo schema ritenta il motore, una volta ([ADR 0014](adr/0014-estensione-review-report.md#retry-del-json-non-valido)). Arriva come `soniae:pipeline:error`; la revisione del Writer è già salvata. Rimedio: un modello più capace o una temperatura più bassa. |
| `summary_invalid_json` | Come sopra per il Summarizer (job `summarize`): la scena resta approvata, senza riassunto. |
| `role_not_configured` | Il ruolo non ha provider o modello assegnato nella matrice. |
| `unsupported_kind` | Tipo di provider sconosciuto al registro dei driver. Dal M7 `anthropic` e `gemini` hanno il loro driver e non lo producono più. |
| `keyring_unavailable` | Il keyring di sistema non è utilizzabile (su Linux serve un Secret Service come gnome-keyring o KWallet). Non c'è fallback in chiaro. |
| `reasoning_exhausted` | Il modello ha speso tutti i token di output nel ragionamento senza produrre testo: alzare `maxOutputTokens` o impostare `reasoningEffort` a `none`. |
| `nothing_to_export` | `ExportManuscript`: nessuna scena con testo corrisponde agli stati scelti. |
| `file_exists` | `ExportManuscript`: la destinazione esiste già e `overwrite` è `false`. |
| `io_error` | `ExportManuscript`: il file di destinazione non si può scrivere (permessi, disco pieno). L'eventuale file esistente resta intatto. |
| `internal` | Qualsiasi altro errore, registrato nei log lato Go. |

## Eventi push (TR-04)

Dal backend verso React, con nomi e payload fissi (`internal/services/events.go`, ADR 0011). I nomi e i tipi vengono dai binding: usare gli helper di `frontend/src/lib/events.ts` (`EVENTS`, `onEvent`) invece di scrivere le stringhe a mano. `onEvent` restituisce la funzione di disiscrizione, da usare come cleanup di `useEffect`.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:pipeline:stage` | `PipelineStageEvent` `{ jobId, sceneId, stage, iteration }` | A ogni cambio di fase: `assembling`, `writing`, `reviewing`, `refining`, `completed`. |
| `soniae:writer:chunk` | `WriterChunkEvent` `{ jobId, sceneId, delta, reasoningDelta }` | Testo in streaming del Writer, a lotti ogni 25 ms (mai un evento per token). Accumulare `delta` per `jobId`. |
| `soniae:reviewer:report` | `ReviewerReportEvent` `{ jobId, sceneId, revisionId, report }` | Report strutturato del Reviewer, uno per ogni fase `reviewing`; `revisionId` è la revisione giudicata. |
| `soniae:pipeline:error` | `PipelineErrorEvent` `{ jobId, sceneId, code, message }` | Fine anomala del job. Il messaggio non contiene mai chiavi o header di autenticazione. |
| `soniae:usage` | `UsageEvent` `{ jobId, sceneId, role, providerId, model, tokensIn, tokensOut, tokensCached, tokensCacheWrite, ttftMs, durationMs, at }` | Dopo ogni chiamata a un LLM del motore, anche se salvare il consumo è fallito. Solo conteggi e tempi. `tokensIn` è il prompt intero; `tokensCached` e `tokensCacheWrite` ne sono parti. Lo usa la Model Matrix per il consumo in tempo reale; non lo emette `TestCritique`. |

Un job annullato con `CancelJob` (o dalla chiusura del progetto) termina con `soniae:pipeline:error` con `code` `"canceled"`: va trattato come chiusura normale, senza avviso di errore; poi `GetJob(jobId)` dice se c'è una proposta parziale (`partial`, vedi «Revisione parziale»). Un job terminato bene chiude con `soniae:pipeline:stage` a `completed`.

### Eventi applicativi (M4)

Dichiarati in `internal/services/events.go` e registrati come gli altri ([ADR 0011](adr/0011-contratto-eventi-tipizzato.md)). Le azioni del menu sono in `MENU_ACTIONS` di `frontend/src/lib/events.ts`.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:app:flush` | `AppFlushEvent` `{ token }` | L'app sta per chiudersi (chiusura della finestra principale, Cmd+Q, voce «Esci»). Salvare ciò che è in sospeso e rispondere con `AppService.FlushDone(token, saved)` **entro 3 s**: dopo, il backend considera il frontend assente e chiude. |
| `soniae:menu` | `MenuEvent` `{ action }` | Voce del menu nativo: `new_project`, `open_project`, `close_project`, `save_version`, `toggle_focus`, `search`, `toggle_navigator`, `toggle_inspector`, `shortcuts`. «Model Matrix» è gestita da Go e non arriva. Acceleratori: [ADR 0013](adr/0013-eventi-applicativi-menu-chiusura.md#menu-nativo-e-finestre). |
| `soniae:config:changed` | `ConfigChangedEvent` `{}` | Dopo ogni modifica riuscita di provider, chiavi API o matrice dei ruoli. |
| `soniae:project:changed` | `ProjectChangedEvent` `{ open, path, title }` | Dopo creazione, apertura, chiusura del progetto e cambio di titolo. `path` e `title` sono vuoti se `open` è `false`. |
| `soniae:ui:prefs` | `UIPrefsChangedEvent` `{ prefs }` | Dopo `AppService.SetUIPrefs`: ogni finestra applica le nuove preferenze (tema, tipografia dell'editor). |

Regole d'uso:

- Risponde a `soniae:app:flush` **solo** la Main Studio Window, perché è l'unica con l'editor. La Model Matrix non ascolta né `flush` né `menu`: ascolta `soniae:config:changed` (ricarica provider e ruoli), `soniae:usage` (consumo in tempo reale), `soniae:project:changed` e `soniae:ui:prefs` (tema). Una sua risposta anticipata farebbe chiudere l'app prima del salvataggio della bozza.
- `saved=true` solo se bozza, beat e moduli sono davvero salvati. Se il salvataggio non riesce, risponde `saved=false` e mostra «Esci comunque» / «Annulla». Non aspettare l'autore: il backend dà solo 3 s (il frontend risponde da sé dopo 2,5 s).
- Senza un progetto aperto il backend non emette `soniae:app:flush`.
- Un'azione di menu che cambia progetto salva prima la bozza.

Avvio e ricaricamento della WebView: la Main Studio Window chiama `GetOpenProject` e, se c'è un progetto, `StudioService.ListJobs` per ricostruire i job in corso e le proposte completate non ancora risolte; senza progetto carica i recenti.
Stato attuale (M8): la pipeline emette `stage` (con `iteration`, vedi «Sequenza delle fasi»), `chunk`, `reviewer:report`, `usage` ed eventualmente `error`. Gli eventi di un job possono arrivare prima che `RunScenePipeline` restituisca il `jobID` (vedi «StudioService»).

## Note sul generatore di binding

- **Slice**: un `[]T` di Go diventa `T[] | null` in TypeScript, anche quando Go non restituisce mai `nil` (per esempio `children` di `TreeNode`, `reviewCriteria`). Normalizzare con `?? []` all'ingresso.
- **Enum**: ogni enum Go (`NodeType`, `SceneStatus`, `AuthorType`, `BibleCategory`, `PipelineMode`, `ProviderKind`, `Role`, `PipelineStage`) è un `enum` TypeScript con in più il membro `$zero = ""` (valore zero di Go). `$zero` non è un valore valido da inviare, tranne dove il significato è «nessuno» (per esempio `status` di atti e capitoli è `""`).
- **`TreeNode` appiattito**: l'embedding Go di `Node` non si vede in TypeScript. `TreeNode` ripete tutti i campi di `Node` e aggiunge `children`.
- **`details` come `RawMessage`**: `BibleEntry.details` e `BibleEntryInput.details` hanno tipo `json.RawMessage`, che il generatore traduce in `any`. Il valore arriva già come oggetto JS; va validato lato UI con un tipo proprio.
- **Timestamp come stringhe**: tutti i `time.Time` sono stringhe RFC 3339 in UTC. Si convertono con `new Date(s)`.
- **Puntatori e opzionali**: `string | null` indica un puntatore Go (`parentId`, `baseRevisionId`, i campi di `UpdateNodeInput`); `null` in un input significa «non modificare».
- **Chiavi in snake_case**: `ReviewReport` e i suoi elementi usano lo snake_case, perché i tag JSON sono lo schema a cui è vincolato il Reviewer (vedi «`ReviewReport`»). Gli altri tipi usano il camelCase.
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
- Portare una scena a `approved` con `UpdateNode` crea la revisione nella stessa transazione, senza duplicati, ma non avvia il Summarizer: per approvare dall'interfaccia si usa `ApproveScene`.
- Le revisioni sono immutabili: l'interfaccia non ha un «modifica revisione».
- `AcceptMerge` accetta un testo fuso ([ADR 0007](adr/0007-diff-merge.md)); l'interfaccia lo costruisce dal diff a blocchi (M6). `RestoreRevision` ripristina una revisione vecchia come nuova revisione.

### Dialog nativi e progetti recenti

- `ChooseProjectToOpen` e `ChooseProjectToCreate` restituiscono `""` se l'utente annulla: non è un errore, la UI deve semplicemente non fare nulla. Il percorso scelto si passa poi a `OpenProject` o `CreateProject`.
- Aprire o creare un progetto aggiunge una voce ai recenti (`recent.json`, in `os.UserConfigDir()/Soniae`) e cambiare il titolo la aggiorna. Alla schermata iniziale: `ListRecentProjects`, e per le voci con `exists: false` proporre `RemoveRecentProject`.
- Un solo progetto aperto alla volta: `OpenProject` e `CreateProject` chiudono il precedente. All'uscita dall'app il progetto viene chiuso con il checkpoint del WAL (`ServiceShutdown`); prima, l'handshake di chiusura chiede al frontend di salvare (vedi «Eventi applicativi»).
- Se il file è aperto da un altro processo, `OpenProject` risponde `project_locked`: spiegare che il progetto è già aperto.

### Segreti

Le chiavi API non passano mai da `ProjectService` né dal file `.soniae`. Solo `ProviderService.SetAPIKey` le riceve (e le scrive nel keyring di sistema). Non vanno registrate nei log, nello stato dell'app né negli eventi.
