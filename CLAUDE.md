# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Stato del progetto

Soniae è uno studio editoriale desktop local-first: un autore orchestra più LLM (locali o cloud, BYOK) nei ruoli **Writer**, **Reviewer** e **Summarizer** per scrivere opere narrative lunghe. Il progetto è **greenfield**: oggi esistono solo i documenti di `Context/` e la configurazione di `.claude/`. Non c'è ancora codice, `Taskfile.yml`, `go.mod` né `package.json`, e la cartella non è un repository git.

Quando nasce lo scaffolding (`wails3 init` o equivalente), aggiorna la sezione «Comandi» con i comandi reali e togli questa nota.

## Documenti di base (sola lettura)

- `Context/Specifiche.md` è la specifica di riferimento (FR-xx funzionali, TR-xx tecnici, NFR). **Non si modifica.**
- `Context/Architettura.excalidraw` è il diagramma dell'architettura, richiamato dalla specifica. **Non si modifica.**
- Una scelta che si discosta dalla specifica si registra con un ADR in `docs/adr/` (cartella da creare al primo ADR), non correggendo la specifica.
- Discrepanze già note tra i due documenti:
  - **editor:** il diagramma dice TipTap, la specifica (TR-01) Milkdown. Vale la specifica.
  - **file unico `.soniae`:** la modalità WAL crea i file `-wal` e `-shm` accanto al progetto. Questo va conciliato con la portabilità di FR-01.1 (per esempio con un checkpoint alla chiusura) e deciso con un ADR.

## Stack (TR-01)

- **Desktop:** Wails v3 su Go 1.26.
- **Frontend:** React 19, TypeScript 5, Vite, MUI, Zustand, editor Milkdown.
- **Persistenza:** SQLite pure-Go (`modernc.org/sqlite`, niente CGO) con FTS5.
- **Segreti:** `zalando/go-keyring`.
- **Distribuzione:** binario unico con `wails3 package` per macOS (Apple Silicon), Windows x64 e Linux (AppImage/deb).

## Architettura

Il layout di riferimento è in TR-02 della specifica. È un modulo Go unico alla radice (`main.go`, `internal/`) con il frontend in `frontend/`.

- **Confine Go ↔ UI.** I metodi pubblici dei servizi in `internal/services` (`ProjectService`, `ProviderService`, `StudioService`) diventano binding TypeScript con `wails3 generate bindings -ts` in `frontend/src/bindings/`, che **non si edita a mano**. Le operazioni lunghe non bloccano: `StudioService.RunScenePipeline(sceneID, mode)` restituisce subito un `jobID`, perché la goroutine con `context.WithCancel` è registrata in una `sync.Map`. `CancelJob(jobID)` la interrompe.
- **Eventi push Go → React (TR-04).** Sono un contratto con payload fissi: `soniae:pipeline:stage`, `soniae:writer:chunk`, `soniae:reviewer:report` e `soniae:pipeline:error`. Gli store Zustand in `frontend/src/stores/` li ascoltano. I delta dello streaming si accumulano lato Go e partono a lotti ogni 25 ms (NFR), mai un evento per token.
- **Pipeline (`internal/engine`).** È una macchina a stati cancellabile: assembling → writing → reviewing → refining → completed.
  - Il context packer costruisce il prompt entro il budget di token del modello. Contiene il system prompt con le regole di stile, le sole schede della Story Bible taggate nella scena (`scene_bible_links`), il rolling summary dei capitoli precedenti, gli ultimi N paragrafi della scena precedente e il beat.
  - Il Reviewer risponde con JSON vincolato a uno schema: `score`, `continuity_alerts`, `style_critiques` e `rewrite_instructions`.
  - In Auto-Refine, se `score < threshold`, il Writer viene richiamato con la bozza e le direttive, al massimo 3 volte.
  - I prompt sono `text/template` in `prompts.go`.
- **LLM (`internal/llm`).** Ci sono tre driver: OpenAI-compatible con SSE (copre anche Ollama, LM Studio, llama.cpp, vLLM e OpenRouter), Anthropic Messages (Extended Thinking, Prompt Caching) e Gemini (Thinking Budget, Context Caching). `registry.go` collega un ruolo al suo profilo (provider, modello e parametri). Il motore conosce solo i ruoli, mai i provider.
- **Persistenza (`internal/store`).** Ogni progetto è un file SQLite (`journal_mode=WAL`, `foreign_keys=ON`) con migrazioni versionate. Lo schema è in TR-03. `manuscript_fts` è una tabella FTS5 autonoma, non legata al contenuto, quindi lo store la aggiorna nella stessa transazione delle revisioni e dei titoli.
- **Multi-finestra (TR-05).** La Main Studio Window ha tre pannelli: Navigator, Editor/Diff e Inspector Revisore. La Model Matrix Window, separata e opzionale, serve per provider, ruoli e consumo di token.

## Invarianti

- **Human-in-the-loop.** L'AI non sovrascrive mai il testo dell'autore. Ogni passaggio del Writer o del Refine crea una nuova riga immutabile in `scene_revisions`, senza mai un UPDATE del contenuto. Prima di ogni generazione si salva una snapshot del testo umano. L'utente accetta o rifiuta a blocchi dal diff.
- **Local-first.** Nessun server dell'app. La rete parte solo dal client verso gli endpoint LLM configurati dall'utente.
- **Segreti.** Le API key stanno solo nel keyring del sistema operativo. Non finiscono mai nel file `.soniae`, che è pensato per essere condiviso o messo sotto git, né nei log o negli eventi.
- **Resilienza.** Autosave dopo 3 s di inattività dell'editor.
- **Budget prestazionali (NFR).** Avvio a freddo sotto 600 ms, RAM a riposo sotto 120 MB, rendering dei token sotto 16 ms.

## Comandi

Sono previsti dalla specifica ma ancora da verificare, perché non esiste uno scaffolding:

```sh
wails3 dev                                  # sviluppo con hot reload
wails3 generate bindings -ts                # rigenera frontend/src/bindings dopo un cambio ai servizi
wails3 package                              # binario distribuibile
go -C <root> vet ./...
go -C <root> test -race -count=1 ./internal/<pkg>/...
go -C <root> test -race -count=1 -run 'TestNome' ./internal/<pkg>/
```

## Ambiente e convenzioni

- **Shell (zsh):** un hook gvm fa fallire le catene `cd X && …`. Usa percorsi assoluti e `go -C`, `git -C`, `task -d`. `grep` è un alias di ugrep: usa `command grep`.
- **Test:** i test non chiamano mai LLM reali e non usano chiavi vere. I driver si provano con `httptest` e stream SSE finti, lo store con un file SQLite temporaneo.
- **Lingua:** codice, commenti e log in inglese; documentazione e UI in italiano.
- **`.claude/settings.json`:** imposta il plan mode di default e salva i piani in `.claude/roadmap/`. Quella cartella contiene anche piani e report di altri progetti (Clarae, MemoBrain), che non descrivono Soniae. Fanno eccezione gli spike `spike-A-W0` (Milkdown/Crepe) e `spike-B-W0` (Wails v3), utili come esperienza sulle librerie.
- **Subagenti:** sono in `.claude/agents/`. Il Go è diviso tra `backend-developer` (store, servizi, export, keyring) e `llm-engine-developer` (`internal/llm`, `internal/engine`). Gli altri sono `frontend-developer`, `qa-engineer`, `reviewer`, `spec-analyst`, `docs-writer` e `release-monitor`.
