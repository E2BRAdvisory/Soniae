# Documento di Specifica Tecnica e Funzionale — **Soniae** (v1.0)

## 1. Visione e Scopo del Sistema

**Soniae** è uno studio editoriale desktop progettato per autori, editor e sceneggiatori che desiderano orchestrare modelli linguistici (locali o cloud) nella stesura strutturata di opere narrative lunghe (romanzi, saggi, raccolte). A differenza dei comuni client di chat, Soniae separa la **memoria narrativa strutturata** (*Story Bible*) dal **ciclo di produzione editoriale**, implementando un'architettura multi-ruolo configurabile in cui modelli distinti operano come **Scrittore** (*Writer*), **Revisore** (*Reviewer*) e **Sintetizzatore** (*Summarizer*).

### Principi Architetturali

![[schemi/Architettura.excalidraw]]

- **Local-First & Zero-Cloud-Lock-in:** I manoscritti risiedono localmente in file autocontenuti (`.soniae`). Nessun dato viene inviato a server proprietari dell'applicazione; le chiamate partono esclusivamente dal client verso gli endpoint LLM configurati dall'utente.

- **Agnosticismo dei Modelli:** Ogni ruolo editoriale può essere associato a un provider e a un modello indipendenti (es. modello locale fine-tuned per la prosa narrativa + modello cloud *reasoning* per l'analisi critica).

- **Human-in-the-Loop:** L'automazione non sovrascrive mai il testo dell'autore senza consenso; ogni ciclo genera revisioni tracciate con confronto *diff* granulare.

## 2. Specifiche Funzionali (FR)

### FR-01: Gestione Progetti e Story Bible

- **FR-01.1 — Creazione e Portabilità:** Ogni opera è salvata come singolo file `.soniae` su filesystem locale, spostabile, versionabile via Git o sincronizzabile su cloud privati.

- **FR-01.2 — Story Bible Strutturata:** Archivio relazionale suddiviso in:

  - *Meta-Progetto:* Titolo, genere, sinossi breve (*logline*), tono di voce, POV (prima/terza persona,onnisciente/limitato), tempo verbale.

  - *Personaggi:* Nome, ruolo narrativo, profilo psicologico, tratti fisici, obiettivi, arco di trasformazione, relazioni e vincoli linguistici.

  - *Worldbuilding & Luoghi:* Schede ambientali, regole del mondo, cronologia eventi (*timeline*narrativa).

- **FR-01.3 — Albero Gerarchico del Manoscritto:** Organizzazione ad albero su 3 livelli: **Parti/Atti → Capitoli → Scene (Beats)**. Ogni scena dispone di stato editoriale (`Bozza`, `In Revisione`, `Da Rivedere`,`Approvata`), obiettivo narrativo (*beat prompt*) e tag di collegamento ai personaggi/luoghi coinvolti.

### FR-02: Configurazione Provider e Modelli LLM

- **FR-02.1 — Registro Provider Multi-Driver:** L'utente può registrare un numero illimitato di provider scegliendo tra:

  - *OpenAI-Compatible API* (copre Ollama, LM Studio, llama.cpp, vLLM, OpenAI, OpenRouter, Groq,Mistral, DeepSeek).

  - *Anthropic Messages API* (supporto nativo a *Extended Thinking* e *Prompt Caching*).

  - *Google Gemini API* (supporto nativo a *Thinking Budget* e *Context Caching*).

- **FR-02.2 — Discovery Dinamica & Health Check:** Interrogazione automatica dell'endpoint `/models`del provider per popolare la lista dei modelli disponibili, con test di connettività e misurazione latenza (*Time-To-First-Token*).

- **FR-02.3 — Matrice di Assegnazione Ruoli:** Configurazione indipendente per ciascuno dei 3 ruoli di sistema:

  1. **Scrittore (*Writer*):** Generazione della prosa narrativa. Parametri: `Provider`, `Model`, `Temperature`(default `0.75`), `Top-P`, `Max Output Tokens`, `System Prompt` personalizzabile.

  2. **Revisore (*Reviewer*):** Analisi critica, verifica di continuità e coerenza stilistica. Parametri:`Provider`, `Model`, `Temperature` (default `0.15`), `Thinking/Reasoning Budget`, criteri di valutazione pesati.

  3. **Sintetizzatore (*Summarizer*):** Compressione automatica delle scene approvate per alimentare la memoria a lungo termine (*Rolling Summary*).

![[schemi/Flusso.excalidraw]]

### FR-03: Pipeline Orchestrata Scrittore Revisore

- **FR-03.1 — Assemblaggio Automatico del Contesto:** Prima di invocare lo Scrittore su una scena,Soniae costruisce il payload rispettando il budget di token del modello:

  - System Prompt + Regole stilistiche del progetto.

  - Schede *Story Bible* filtrate esclusivamente sui personaggi e luoghi taggati nella scena corrente.

  - *Rolling Summary* dei capitoli precedenti + ultimi $N$ paragrafi integrali della scena precedente (per continuità sintattica immediata).

  - *Beat* (scaletta dettagliata) della scena corrente.

- **FR-03.2 — Generazione in Streaming (Writer):** Output in tempo reale nell'editor con conteggio live di token/secondo e possibilità di interruzione immediata (*Stop Generation*).

- **FR-03.3 — Revisione Strutturata (Reviewer):** Al termine della stesura (su comando o in modalità automatica), il Revisore analizza il testo producendo un report vincolato a uno schema JSON:

  - `score` (1–10) e valutazione sintetica.

  - `continuity_alerts`: contraddizioni rilevate rispetto alle schede personaggi/worldbuilding.

  - `style_critiques`: segnalazioni su ritmo, *show-don't-tell*, ripetizioni lessicali, dialoghi.

  - `rewrite_instructions`: lista ordinata di direttive operative per la riscrittura.

- **FR-03.4 — Ciclo Iterativo Controllato:** Se attivata la modalità *Auto-Refine*, qualora `score < threshold`(es. `8.0`) e `iteration < max_loops` (max 3), Soniae re-invoca lo Scrittore allegando la bozza precedente e le `rewrite_instructions` del Revisore.

### FR-04: Editor, Diff Viewer ed Esportazione

- **FR-04.1 — Editor Narrativo:** Editor Markdown/Rich-Text con modalità *Focus* (senza distrazioni),statistiche in tempo reale (parole, battute, tempo di lettura stimato) e ricerca full-text istantanea su tutto il libro.

- **FR-04.2 — Versioning & Diff Fianco a Fianco:** Ogni passaggio di Scrittore o Revisore crea una snapshot immutabile (`v1`, `v2`, ...). L'utente può visualizzare le differenze riga-per-riga/parola-per-parola e accettare o rifiutare singoli blocchi.

- **FR-04.3 — Export Editoriale:** Compilazione del manoscritto (filtrabile per stato scena) in **Markdown (`.md`)**, **DOCX (`.docx`)** e **EPUB 3 (`.epub`)** con frontespizio e indice generati automaticamente.

## 3. Specifiche Tecniche e Architetturali (TR)

### TR-01: Stack Tecnologico

- **Runtime Desktop:** **Wails v3** (v3.0+ su Go 1.26) con backend nativo per WebView (WKWebView su macOS, WebView2 su Windows, WebKitGTK 6.0 su Linux).

- **Frontend:** **React 19 + TypeScript 5.x**, bundler **Vite**, styling **MUI v9.6.0**, gestione stato client con **Zustand**, editor basato su **Milkdown** (https://milkdown.dev/).

- **Persistenza:** **SQLite** integrato tramite driver pure-Go `modernc.org/sqlite` (zero dipendenze CGO/GCC, compilazione cross-platform statica) con estensione **FTS5** abilitata per la ricerca full-text.

- **Gestione Segreti:** `zalando/go-keyring` per delegare la custodia delle API Key al Keychain di sistema (macOS Keychain, Windows Credential Manager, Linux Secret Service).

### TR-02: Architettura del Backend Go (Wails v3 Services)

In Wails v3 l'architettura si fonda su **Services** Go strutturati, i cui metodi pubblici generano automaticamente moduli ES/TypeScript tipizzati tramite `wails3 generate bindings -ts`.

Plaintext

```
soniae/
├── main.go                          # Inizializzazione application.New, finestre e Services
├── Taskfile.yml                     # Pipeline build, generazione bindings e packaging
├── internal/
│   ├── domain/                      # Modelli di dominio puri (Project, Scene, StoryNode, ReviewReport)
│   ├── store/                       # Layer SQLite (WAL mode, migrazioni versionate, query FTS5)
│   ├── keyring/                     # Wrapper sicuro per lettura/scrittura API key OS
│   ├── llm/                         # Motore agnostico multi-provider
│   │   ├── registry.go              # Gestione provider e risoluzione profili ruolo
│   │   ├── client_openai.go         # Client SSE streaming + JSON Schema (OpenAI/Ollama/OpenRouter)
│   │   ├── client_anthropic.go      # Client Anthropic Messages + Prompt Caching
│   │   └── client_gemini.go         # Client Google Gemini + Thinking Config
│   ├── engine/                      # Orchestratore multi-agente
│   │   ├── context_packer.go        # Token budgeting e assemblaggio contesto narrativo
│   │   ├── pipeline.go              # Macchina a stati Writer <-> Reviewer cancellabile via context.Context
│   │   └── prompts.go               # Template Go (text/template) per prompt di sistema e critica
│   ├── export/                      # Generatori EPUB, DOCX, Markdown
│   └── services/                    # Interfaccia esposta a Wails v3
│       ├── project_service.go       # CRUD progetti, capitoli, scene, Story Bible
│       ├── provider_service.go      # Configurazione LLM, test connessione, mappatura ruoli
│       └── studio_service.go        # Avvio/stop pipeline, gestione revisioni, export
└── frontend/
    └── src/
        ├── bindings/                # Codice TypeScript auto-generato da Wails v3
        ├── stores/                  # Store Zustand sincronizzati con eventi Wails
        └── features/                # Moduli UI: editor, bible, reviewer-panel, llm-matrix
```

### TR-03: Schema Database SQLite (`.soniae`)

Ogni file progetto implementa SQLite in modalità `PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`:

SQL

```
CREATE TABLE project_meta (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    genre TEXT,
    logline TEXT,
    pov TEXT,
    tense TEXT,
    style_guide TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bible_entries (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK(category IN ('character', 'location', 'lore', 'timeline')),
    name TEXT NOT NULL,
    summary TEXT,
    details_json TEXT NOT NULL, -- Attributi strutturati (arco, tratti, vincoli)
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE manuscript_nodes (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES manuscript_nodes(id) ON DELETE CASCADE,
    node_type TEXT NOT NULL CHECK(node_type IN ('act', 'chapter', 'scene')),
    sort_order INTEGER NOT NULL,
    title TEXT NOT NULL,
    beat_prompt TEXT,           -- Istruzioni narrative per lo Scrittore
    summary TEXT,               -- Rolling summary generato dal Sintetizzatore
    status TEXT DEFAULT 'draft',
    active_revision_id TEXT
);

CREATE TABLE scene_bible_links (
    scene_id TEXT REFERENCES manuscript_nodes(id) ON DELETE CASCADE,
    bible_id TEXT REFERENCES bible_entries(id) ON DELETE CASCADE,
    PRIMARY KEY (scene_id, bible_id)
);

CREATE TABLE scene_revisions (
    id TEXT PRIMARY KEY,
    scene_id TEXT NOT NULL REFERENCES manuscript_nodes(id) ON DELETE CASCADE,
    version_num INTEGER NOT NULL,
    author_type TEXT NOT NULL CHECK(author_type IN ('human', 'writer_ai', 'refine_ai')),
    model_used TEXT,
    content_md TEXT NOT NULL,
    word_count INTEGER NOT NULL,
    review_report_json TEXT,    -- Output JSON strutturato del Revisore associato a questa versione
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE VIRTUAL TABLE manuscript_fts USING fts5(
    scene_id UNINDEXED,
    title,
    content_md
);
```

### TR-04: Contratti di Comunicazione Backend Frontend (Wails v3 Events)

Per garantire reattività senza bloccare il thread UI durante le generazioni lunghe:

- **Comandi (RPC Asincrone via Bindings):** `StudioService.RunScenePipeline(sceneID, mode)` avvia una goroutine con `context.WithCancel` registrata in una mappa concorrente (`sync.Map`) e restituisce immediatamente un `jobID`. L'utente può interrompere il flusso chiamando `StudioService.CancelJob(jobID)`.

- **Eventi Push (Go → React):**

  - `soniae:pipeline:stage` → `{ jobId, sceneId, stage: "assembling" | "writing" | "reviewing" | "refining" | "completed", iteration }`

  - `soniae:writer:chunk` → `{ jobId, sceneId, delta, reasoningDelta }`

  - `soniae:reviewer:report` → `{ jobId, sceneId, revisionId, report: ReviewReport }`

  - `soniae:pipeline:error` → `{ jobId, sceneId, code, message }`

### TR-05: Supporto Multi-Finestra Nativo

Sfruttando il window manager nativo di Wails v3:

1. **Main Studio Window:** Finestra principale a 3 pannelli (Navigator, Editor/Diff, Inspector Revisore).

2. **Model Matrix Window (Finestra Secondaria Opzionale):** Finestra nativa indipendente per configurare provider, testare prompt di critica e monitorare il consumo token per singolo ruolo in tempo reale.

## 4. Requisiti Non Funzionali (NFR)

- **Prestazioni:** Avvio a freddo inferiore a `600 ms`; consumo RAM a riposo inferiore a `120 MB`; latenza di rendering dei token in streaming inferiore a `16 ms` (batching dei chunk SSE lato Go ogni `25 ms` per evitare saturazione del bridge IPC).

- **Resilienza:** Salvataggio automatico su SQLite ogni `3 secondi` di inattività dell'editor e snapshot automatica pre-generazione AI per impedire qualsiasi perdita di testo.

- **Distribuzione:** Singolo binario compilato tramite `wails3 package` per **macOS (Apple Silicon)**, **Windows (x64)** e **Linux (AppImage/deb)**.