# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M3 completata (pipeline Writer).** Il backend genera una scena in streaming con un modello locale o OpenAI-compatible, salva il risultato come revisione AI senza toccare la bozza dell'autore e adatta il contesto alla finestra del modello. Crea e apre i progetti `.soniae`, gestisce albero, scene, revisioni, Story Bible e ricerca, registra i provider e conserva le chiavi nel keyring di sistema. Anthropic e Gemini sono registrabili ma non ancora collegabili; Reviewer e Auto-Refine non sono ancora disponibili. Manca ancora l'interfaccia editoriale, che arriverà con le prossime milestone.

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
internal/engine       pipeline Writer: context packer, prompt, batching degli eventi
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
