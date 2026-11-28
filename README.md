# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M2 completata (provider e driver OpenAI-compatible).** Il backend crea e apre i progetti `.soniae` e gestisce albero, scene, revisioni, Story Bible e ricerca; registra i provider, conserva le chiavi nel keyring di sistema, scopre i modelli e prova la connessione. Anthropic e Gemini sono registrabili ma non ancora collegabili, e la pipeline è ancora un segnaposto. L'interfaccia editoriale non esiste ancora e arriverà con le prossime milestone.

## Requisiti

- Go ≥ 1.24 con `GOTOOLCHAIN=auto` (il default): il progetto richiede Go 1.26 e il comando `go` scarica da solo la toolchain giusta
- Node 24 e Yarn 4
- [Task](https://taskfile.dev) 3

## Avvio rapido

`wails3` (v3.1.0) e `golangci-lint` (v2.15.0) non vanno installati a mano: `task` li installa alla prima esecuzione in `.tools/bin`, a versione fissa, e li usa al posto di quelli eventualmente presenti nel `PATH`.

```sh
task tools     # facoltativo: installa subito i tool fissati
task dev       # sviluppo con hot reload
task ci        # tutti i controlli: binding aggiornati, vet, lint, typecheck, test, build
task package   # pacchetto distribuibile (su macOS: bin/soniae.app)
```

`task --list` elenca tutti i comandi.

## Provider e chiavi API

I provider e la matrice dei ruoli sono in `config.json` nella cartella di configurazione dell'app (`Soniae` dentro la cartella utente del sistema). Le chiavi API stanno **solo nel keyring del sistema** (service `soniae`): non sono mai nel file `.soniae`. Su Linux serve un Secret Service (gnome-keyring o KWallet); senza, la chiave non si salva e non c'è alcun ripiego in chiaro. Per i modelli locali con thinking conviene impostare lo sforzo di ragionamento a `none` ([ADR 0012](docs/adr/0012-reasoning-e-adattamento-parametri.md)).

I test non usano mai LLM reali. Facoltativo, con un Ollama in esecuzione:

```sh
SONIAE_OLLAMA_MODEL=gemma3:1b-it-qat task test-ollama   # SONIAE_OLLAMA_URL, se serve, vale http://localhost:11434/v1 di default
```

## Struttura

```
main.go               avvio dell'applicazione Wails, finestre e servizi
internal/domain       modello di dominio
internal/services     API esposta al frontend (binding TypeScript generati)
internal/store        persistenza SQLite del file .soniae, con migrazioni e FTS5
internal/appconfig    configurazione dell'app fuori dal progetto (provider, ruoli, progetti recenti)
internal/keyring      chiavi API nel keyring del sistema
internal/llm          driver dei provider (OpenAI-compatible), registro dei ruoli, SSE
frontend/             React 19 + TypeScript + Vite + MUI
frontend/src/bindings binding generati con "task gen" (non si modificano a mano)
build/                configurazione e asset di packaging per macOS, Windows e Linux
docs/adr/             decisioni architetturali
Context/              specifica e diagramma di riferimento (sola lettura)
```

## Documentazione

- [Specifica](Context/Specifiche.md)
- [Decisioni architetturali (ADR)](docs/adr/README.md)
- [Contratto dei servizi per il frontend](docs/contratto-servizi.md)
- [Changelog](CHANGELOG.md)
- [Baseline delle prestazioni](docs/baseline-prestazioni.md)
