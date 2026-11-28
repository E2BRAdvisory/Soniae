# Piano di implementazione di Soniae v1.0

## Context

Soniae è ancora greenfield: ci sono solo `Context/Specifiche.md`, `Context/Architettura.excalidraw`, `CLAUDE.md` e gli agenti in `.claude/agents/`. L'obiettivo è arrivare alla v1.0 completa della specifica (FR-01…FR-04, TR-01…TR-05, NFR).

Decisioni prese con l'utente:
- **package manager:** Yarn 4;
- **versionamento:** git locale dal passo 0 (servono i worktree per i lavori in parallelo);
- **strategia:** **MVP verticale**, cioè prima un percorso completo e usabile, poi le altre funzioni.

La specifica resta in sola lettura: dove questo piano la integra o se ne discosta, la scelta si registra con un ADR in M0.

**Ambiente verificato** (28/11/2026):
- toolchain: Go 1.24.12 attivo, con 1.27.3 e 1.27.4 disponibili in gvm; Node 24.11; Yarn 4.18.1; Task 3.54; `wails3` non installato;
- versioni stabili: Wails v3.1.0, `@wailsio/runtime` 3.1.0, React 19.3.1, MUI 9.6.0 (esiste, come dice la specifica), Milkdown/Crepe 7.23.1, Zustand 5.1, Vite 8.4;
- TypeScript: l'ultima versione è la 7.0, ma la specifica chiede la 5.x, quindi si usa la 5.9.

## Decisioni di progetto (ADR da scrivere in M0, stato «proposta»)

| ADR | Decisione | Motivo |
|---|---|---|
| 0001 Toolchain | `go 1.26` in `go.mod`, compilato con Go ≥1.26 (va bene l'1.27 di gvm); Wails v3.1.0 fissato; TS 5.9 | Allinea TR-01 alle versioni reali |
| 0002 File `.soniae` e WAL | `PRAGMA locking_mode=EXCLUSIVE` impostato **prima** di `journal_mode=WAL` (niente `-shm`, lock tra processi nativo); checkpoint dopo ogni revisione e `wal_checkpoint(TRUNCATE)` alla chiusura; app a istanza singola (`SingleInstance` di Wails), un progetto aperto per istanza; «Salva copia» con `VACUUM INTO` | Concilia WAL e portabilità (FR-01.1) senza un lock fatto in casa |
| 0003 Editor | Milkdown/Crepe, non TipTap (il diagramma diverge), ridotto alle funzioni per la prosa (niente tabelle, LaTeX, immagini). Markdown canonico in `content_md`: una funzione unica `canonicalize()` (lo stesso serializer di Milkdown) normalizza testo AI, bozze e i due lati del diff, e non si salva una bozza identica a quella caricata. Lo streaming (FR-03.2) avviene **nel canvas dell'editor**, in una vista «Proposta AI» in sola lettura accanto alla bozza dell'autore; durante un job la bozza della scena è bloccata | TR-01, FR-03.2, niente diff spuri |
| 0004 Working copy | Nuova tabella `scene_drafts(scene_id PK, content_md, base_revision_id, draft_version, updated_at)` (`draft_version` serve alla concorrenza ottimistica). L'autosave (3 s) scrive solo lì. Le revisioni immutabili nascono da: snapshot `human` prima di ogni generazione AI, «Salva versione», accettazione di un merge, cambio di stato in Approvata | Altrimenti l'autosave creerebbe migliaia di revisioni, oppure costringerebbe a fare UPDATE su revisioni immutabili |
| 0005 Integrazioni allo schema | `project_settings` (soglia e max loop di Auto-Refine, criteri pesati, N paragrafi, stile); `revision_reviews(id, revision_id, job_id, score, report_json, created_at)`, che sostituisce l'UPDATE di `review_report_json` su una revisione immutabile; `llm_usage` (job, ruolo, modello, token in/out/cached, TTFT); `project_meta.tone`; CHECK su `status` (`draft`, `in_review`, `needs_revision`, `approved`, mappati su Bozza, In Revisione, Da Rivedere, Approvata); relazioni tra personaggi in `details_json` con schema; FTS5 con `tokenize='unicode61 remove_diacritics 2'`; ID UUIDv7; `sort_order` a intervalli (passo 1024); `schema_migrations` | TR-03 non copre impostazioni, review, consumo di token (TR-05), tono (FR-01.2) e migrazioni |
| 0006 Config applicativa | Provider e matrice dei ruoli a livello di app in `os.UserConfigDir()/Soniae/config.json`; chiavi nel keyring con service `soniae` e account `provider:<id>`; override per progetto opzionale in `project_settings` | Il file `.soniae` è condivisibile: niente endpoint privati né chiavi dentro |
| 0007 Diff e merge | Diff calcolato nel frontend con `diff` (jsdiff, opzione `intlSegmenter` per gli apostrofi): blocchi = paragrafi, dettaglio a parola, con entrambi i lati passati da `canonicalize()`. La base è la snapshot presa all'avvio del job, che coincide con la bozza perché questa è bloccata durante il job. L'accettazione parziale produce un Markdown fuso, inviato a `StudioService.AcceptMerge(sceneID, baseRevisionID, mergedMD)`. Il backend verifica che la base sia ancora attiva, crea una revisione `human` e la rende attiva | Human-in-the-loop (FR-04.2), concorrenza ottimistica |
| 0008 Rolling summary | Il Summarizer parte quando una scena diventa Approvata e scrive `summary` della scena; il riassunto del capitolo si rigenera dai riassunti delle scene. Il packer usa i riassunti dei capitoli precedenti più quelli delle scene precedenti del capitolo corrente | Precisa FR-02.3 e FR-03.1 |
| 0009 Budget dei token | `RoleProfile.context_window`, letto in automatico da Ollama `/api/show` e LM Studio `/api/v0/models`, altrimenti inserito dall'utente. Stimatore euristico per famiglia di modelli con margine del 10%; `count_tokens`/`countTokens` solo sul payload finale | Budget di FR-03.1: OpenAI `/models` non espone la finestra di contesto |
| 0010 Export | `goldmark` (AST) e writer propri: DOCX come OOXML minimale in `archive/zip`, EPUB 3 (nav, OPF, XHTML) in `archive/zip`, MD concatenato; frontespizio e indice generati | Pure-Go, poche dipendenze, nessun CGO |

## Architettura di dettaglio

**Go** (modulo unico `github.com/<owner>/soniae` alla radice; layout di TR-02):
- `internal/domain`: `Project`, `StoryNode` (act, chapter, scene), `BibleEntry`, `Revision`, `Draft`, `ReviewReport` (struct con tag JSON = schema JSON del Reviewer), `SceneStatus`, `RoleProfile`.
- `internal/store`:
  - `Open(path)` e `Create(path)` con PRAGMA, lock e migrazioni embedded (`embed.FS`, file numerati);
  - repository per nodi (`Move` e `Reorder` aggiornano `sort_order`), bible e link, revisioni (solo INSERT), bozze, impostazioni e consumo;
  - `Search(q)` su FTS5 con `snippet()`;
  - l'FTS si aggiorna nella stessa transazione e indicizza bozza e titolo.
- `internal/keyring`: interfaccia `Secrets` (Get/Set/Delete), con implementazione `go-keyring` e un fake per i test. Su Linux senza Secret Service mostra un errore chiaro con istruzioni; non esiste un fallback in chiaro.
- `internal/llm`:
  - interfaccia `Provider { Models(ctx); Stream(ctx, Req) iter.Seq2[Chunk, error]; GenerateJSON(ctx, Req, schema) (json.RawMessage, Usage, error); CountTokens? }`;
  - `Chunk{Delta, ReasoningDelta, Usage}`;
  - `registry.go` risolve un `Role` in `(Provider, RoleProfile)`;
  - driver `client_openai.go` (SSE, `response_format: json_schema`, `format` per Ollama), `client_anthropic.go`, `client_gemini.go`;
  - parser SSE condiviso `sse.go`: `bufio.Reader` e non `Scanner` (che si ferma a 64 KB per riga); OpenAI con `stream_options.include_usage`; Gemini con `?alt=sse`; Anthropic con gli eventi `ping` ed `error`; TTFT misurato sul primo delta;
  - `GenerateJSON` prova `json_schema`, poi ripiega su `json_object` (o `format` di Ollama) con validazione;
  - i profili supportano `reasoning_effort` per gli OpenAI-compatible e i parametri del Summarizer.
- `internal/engine`:
  - `context_packer.go` (`Pack(sceneID, profile) (Prompt, PackReport)`, con taglio deterministico);
  - `prompts.go` (template embedded);
  - `pipeline.go` (stati, Auto-Refine, `JobManager` con `sync.Map` di `cancel`);
  - `emitter.go` (`Emitter` astratto più `Batcher` a 25 ms con flush finale e clock iniettabile).
- `internal/export`: `Compile(store, filter)`, poi i writer MD, DOCX ed EPUB.
- `internal/services`: `ProjectService`, `ProviderService`, `StudioService` (sottili, delegano). Gli eventi `soniae:*` si registrano con `application.RegisterEvent[T]` in `internal/services/events.go`, così i payload diventano tipi TS generati (in M0 si verifica che v3.1.0 lo supporti). Gli eventi arrivano a tutte le finestre e ogni finestra filtra quelli che le servono.
- `main.go`: `application.New` con `SingleInstance`, servizi, Main Studio Window e Model Matrix Window (creata pigramente su richiesta, URL `/#/matrix`), menu nativo. Alla chiusura, un hook `WindowClosing` annulla la chiusura, emette `soniae:app:flush` e aspetta la conferma del frontend (con timeout); poi annulla i job, fa il checkpoint e chiude.

**Frontend** (`frontend/src`):
- `bindings/` è generato;
- `lib/events.ts` contiene le costanti e i tipi degli eventi;
- `stores/`: `projectStore`, `sceneStore` (bozza e autosave), `pipelineStore` (job per `jobId`/`sceneId`), `providerStore`;
- `features/`: `navigator`, `editor` (Milkdown, Focus, statistiche), `bible`, `reviewer-panel`, `diff`, `llm-matrix`, `search`, `export`;
- `app/`: shell MUI a 3 pannelli, routing a hash per le due finestre, tema chiaro e scuro;
- test con vitest e Testing Library, binding ed eventi simulati.

## Milestone e work package

Il flusso di ogni WP è: `spec-analyst` (brief), sviluppatore, `qa-engineer`, `reviewer`, `docs-writer`, poi commit su richiesta. I WP del Go segnati ∥ possono girare in parallelo in worktree. Il frontend lavora nel checkout principale, dopo `task gen`.

### M0 — Fondamenta
- **Toolchain:**
  - installa `wails3` v3.1.0 con `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0` e controlla con `wails3 doctor`;
  - usa Go ≥1.26 (`gvm use go1.27.4` oppure installa la 1.26).
- **Repository:** `git init`, `.gitignore` (`build/bin`, `frontend/node_modules`, `*.soniae-wal`, `*.soniae-shm`), primo commit con `Context/`, `CLAUDE.md` e `.claude/`.
- **Scaffolding:**
  - `wails3 init -t react-ts` adattato alla radice e al layout di TR-02;
  - frontend migrato a Yarn 4 (`nodeLinker: node-modules`), MUI 9.6, Zustand, Milkdown/Crepe, vitest, eslint e prettier;
  - `golangci-lint` configurato.
- **`Taskfile.yml`:** `dev`, `build`, `package`, `gen` (binding), `test` (Go con `-race`), `test-fe`, `lint`, `typecheck` e `ci` (che li comprende tutti, più `check-gen`: il diff dei binding rigenerati deve essere vuoto).
- **Documenti:** ADR 0001–0010 (`docs-writer`); `CLAUDE.md` aggiornato con i comandi reali (va tolto anche il riferimento agli spike in `.claude/roadmap/`, ormai svuotata); README minimo.
- **Spike di verifica (in M0, non dopo):**
  - modernc con FTS5 (`CREATE VIRTUAL TABLE … fts5`, `snippet()`, il tokenizer di ADR 0005) e `locking_mode=EXCLUSIVE` insieme a WAL;
  - `RegisterEvent` tipizzato;
  - smoke test di `wails3 package` su macOS;
  - una prima misura di avvio a freddo e RAM, come baseline.
- **Uscita:** `task dev` apre la finestra; `task ci` è verde; c'è un binding `Ping` di esempio, generato e chiamato dal frontend; gli spike sono riportati negli ADR.

### M1 — Dominio e store (`backend-developer`) ∥ M2
- **Prima di tutto si fissano le firme:** `ProjectService`, `ProviderService` e `StudioService`, con i tipi degli eventi, entrano come stub che restituiscono dati finti. Dopo `task gen` il frontend (M4a) può partire in parallelo.
- Tipi di dominio; schema TR-03 più le tabelle di ADR 0004/0005 come migrazione 0001; `Open`/`Create`/`Close` con lock e checkpoint.
- CRUD dell'albero a 3 livelli con vincoli di gerarchia (le scene stanno solo nei capitoli, i capitoli negli atti); stati della scena; Bible con le 4 categorie e `details_json`; link scena-bible.
- Revisioni immutabili (`version_num` crescente), bozze, FTS coerente, `Search`.
- `ProjectService`: `CreateProject`, `OpenProject`, `CloseProject`, `GetTree`, `CreateNode`, `MoveNode`, `UpdateNode`, `DeleteNode`, `SaveDraft`, `GetScene`, `ListRevisions`, `GetRevision`, `SnapshotScene`, CRUD della bible, `LinkBible`, `Search`, `GetProjectMeta`/`UpdateProjectMeta`, impostazioni.
- **Test:** tabelle con `t.TempDir()`; riapertura del file; cascade; FTS dopo update e delete; nessun file `-wal` dopo `Close`; lock rifiutato da una seconda apertura.

### M2 — Provider e driver OpenAI-compatible (`llm-engine-developer`; keyring e config: `backend-developer`) ∥ M1
- `internal/keyring` e config applicativa (ADR 0006).
- Interfaccia `Provider`, `sse.go`, `client_openai.go` (stream, `/models`, health check con TTFT, `GenerateJSON`), registry dei ruoli con i default di FR-02.3 (Writer 0.75, Reviewer 0.15).
- `ProviderService`: `ListProviders`, `SaveProvider`, `DeleteProvider`, `SetAPIKey` (la chiave non torna mai al frontend), `DiscoverModels`, `TestConnection`, `GetRoleMatrix`/`SetRoleMatrix`.
- **Test:** `httptest` con SSE registrati (chunk spezzati, `[DONE]`, errore a metà, reasoning `<think>`/`reasoning_content`), cancellazione, chiave assente dagli errori.

### M3 — Pipeline Writer (`llm-engine-developer`)
- Context packer v1: system e stile, bible filtrata, ultimi N paragrafi della scena precedente, beat, budget (ADR 0009); il rolling summary arriva in M5.
- `JobManager`, stati assembling → writing → completed, `Batcher` a 25 ms, snapshot `human` prima della generazione, salvataggio della revisione `writer_ai` con `model_used` e `llm_usage`.
- `StudioService`: `RunScenePipeline(sceneID, mode)` → `jobID`, `CancelJob`, `ListJobs`. Eventi `soniae:pipeline:stage`, `soniae:writer:chunk`, `soniae:pipeline:error`.
- **Test:** clock finto per il batching; cancellazione in ogni stato senza leak (`goleak`); budget sforato; la revisione attiva resta invariata.

### M4 — Frontend MVP (`frontend-developer`, nel checkout principale)
- **M4a** (può partire dopo gli stub di M1):
  - shell MUI a 3 pannelli; avvio con progetti recenti, Nuovo e Apri (dialog nativi via binding);
  - Navigator: albero con creazione, rinomina, drag-and-drop, cancellazione con conferma; badge di stato e conteggio delle parole;
  - editor Milkdown caricato in lazy, con `canonicalize()`, bozza e autosave a 3 s (debounce più flush su blur e su `soniae:app:flush`);
  - statistiche live (parole, battute, tempo di lettura).
- **M4b:**
  - Story Bible: meta-progetto (logline, tono, POV, tempo verbale), schede per categoria, relazioni;
  - Inspector della scena: beat, stato, tag della bible.
- **M4c** (dopo M3):
  - «Genera» blocca la bozza e apre la vista «Proposta AI» nel canvas, con streaming, token/s e Stop;
  - a fine job la proposta si accetta in blocco (il merge a blocchi arriva in M6) oppure si scarta;
  - la bozza si sblocca a fine job, anche se il job è annullato o finisce in errore.
- **M4d:** Model Matrix minima come seconda finestra nativa (provider, chiave, discovery, test e TTFT, ruoli e parametri, `context_window`).
- **🎯 Cancello MVP:** con Ollama o LM Studio in locale si crea un progetto, si scrive il beat, si genera in streaming, si interrompe, si rigenera, si accetta, si riapre il file e il testo è persistito. Si misurano avvio a freddo e RAM, confrontandoli con la baseline di M0 e con gli NFR; da qui in poi la misura si ripete a ogni milestone.

### M5 — Reviewer, Auto-Refine, Summarizer (`llm-engine-developer`, poi `frontend-developer`)
- `ReviewReport` con schema JSON e validazione; un retry se il JSON non è valido, poi `soniae:pipeline:error` con code `review_invalid_json`; criteri pesati da `project_settings`.
- Stati reviewing e refining: Auto-Refine solo se `score < threshold` e `iteration < max_loops` (al massimo 3); revisioni `refine_ai`; report in `revision_reviews`; `soniae:reviewer:report`.
- Summarizer su Approvata (ADR 0008), rolling summary nel packer.
- **Frontend:** Inspector Revisore (score, continuity alerts collegati alle schede, style critiques, rewrite instructions), modalità `mode` (solo writer, writer+review, auto-refine), soglia nelle impostazioni del progetto.

### M6 — Versioning e diff (`frontend-developer`; `AcceptMerge`: `backend-developer`)
- Ricerca full-text globale (Cmd+Shift+F) con snippet e salto alla scena (il backend esiste da M1).
- Cronologia delle revisioni con autore, modello e score; diff fianco a fianco a riga e a parola (jsdiff); accetta o rifiuta per blocco; `AcceptMerge` con concorrenza ottimistica (ADR 0007); ripristino di una revisione vecchia come nuova revisione.

### M7 — Driver Anthropic e Gemini, consumo di token (`llm-engine-developer`, poi `frontend-developer`)
- **Anthropic:** Messages in streaming, Extended Thinking (`thinking_delta` → `reasoningDelta`), `cache_control` sul blocco stabile (system + bible), JSON tramite tool o structured output, `count_tokens`.
- **Gemini:** `streamGenerateContent` in SSE, `thinkingConfig.thinkingBudget`, context caching, `responseSchema`, `countTokens`.
- **Model Matrix:** consumo per ruolo in tempo reale (da `llm_usage` e da un evento `soniae:usage`, nuovo e da dichiarare nell'ADR 0005), test dei prompt di critica.

### M8 — Focus e rifiniture dell'editor (`frontend-developer`)
- Modalità Focus; scorciatoie da tastiera; a11y; rifinitura dei temi. La ricerca full-text è anticipata in M6.

### M9 — Export (`backend-developer`, poi `frontend-developer`)
- `Compile` filtrabile per stato; MD, DOCX ed EPUB 3 con frontespizio e indice (ADR 0010); scrittura atomica; validazione con `epubcheck` (se disponibile) e apertura in Word/Pages; dialog di export nella UI.

### M10 — NFR, packaging, rilascio 1.0 (`qa-engineer`, `release-monitor`, `docs-writer`)
- **Misure:** avvio a freddo <600 ms, RAM a riposo <120 MB, rendering dei chunk <16 ms (profiling di React, `startTransition`, buffer dei delta), code splitting di Milkdown e diff.
- **Resilienza:** kill -9 durante la generazione e durante l'autosave, poi riapertura senza perdite.
- `wails3 package` per macOS arm64 (firma e notarizzazione da decidere con l'utente), Windows x64 e Linux AppImage/deb; prove manuali sugli altri due OS dichiarate.
- README, guida utente (provider locali e cloud, chiavi nel keyring), CHANGELOG 1.0.0, tag su istruzione.

## Dipendenze e parallelismo

M0 → (M1 ∥ M2) → M3 → M4c/M4d [MVP]. M4a e M4b partono dopo gli stub di M1, in parallelo a M2 e M3. Poi M5 → M6 → (M7 backend ∥ M9 backend) → M8 → M10. Il frontend è sempre seriale, nel checkout principale; il Go va in worktree.

## Verifica

- **Per WP:** `go -C <root> test -race -count=1 ./internal/<pkg>/...` e i test mirati con `-run`; vitest dei file toccati; `task ci` verde prima di ogni commit; rilievi del `reviewer` chiusi.
- **End-to-end per milestone:** `task dev` con un modello locale (Ollama), seguendo lo scenario del cancello MVP più le funzioni della milestone (review e refine con soglia, diff e merge parziale, export aperto in un lettore EPUB e in Word).
- **Nessun test automatico chiama provider reali;** le prove con Anthropic o Gemini reali sono manuali e solo su richiesta.
