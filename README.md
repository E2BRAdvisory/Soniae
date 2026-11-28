# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M0, fondamenta.** L'app si avvia e verifica il collegamento con il backend; le funzioni editoriali arrivano dalle prossime milestone.

## Requisiti

- Go ≥ 1.26 (sviluppato con Go 1.27.4)
- [Wails v3](https://v3.wails.io) CLI 3.1.0: `go install github.com/wailsapp/wails/v3/cmd/wails3@v3.1.0`, poi `wails3 doctor`
- Node 24 e Yarn 4
- [Task](https://taskfile.dev) 3
- golangci-lint 2

## Avvio rapido

```sh
task dev       # sviluppo con hot reload
task ci        # tutti i controlli: binding aggiornati, vet, lint, typecheck, test, build
task package   # pacchetto distribuibile (su macOS: bin/soniae.app)
```

`task --list` elenca tutti i comandi.

## Struttura

```
main.go               avvio dell'applicazione Wails, finestre e servizi
internal/domain       modello di dominio
internal/services     API esposta al frontend (binding TypeScript generati)
internal/store        persistenza SQLite del file .soniae
frontend/             React 19 + TypeScript + Vite + MUI
frontend/src/bindings binding generati con "task gen" (non si modificano a mano)
build/                configurazione e asset di packaging per macOS, Windows e Linux
docs/adr/             decisioni architetturali
Context/              specifica e diagramma di riferimento (sola lettura)
```

## Documentazione

- [Specifica](Context/Specifiche.md)
- [Decisioni architetturali (ADR)](docs/adr/README.md)
- [Baseline delle prestazioni](docs/baseline-prestazioni.md)
