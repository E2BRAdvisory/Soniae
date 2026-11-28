# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M1 completata (dominio e store).** Il backend crea e apre i progetti `.soniae` e gestisce albero, scene, revisioni, Story Bible e ricerca; i provider e la pipeline sono ancora segnaposto. L'interfaccia editoriale non esiste ancora e arriverà con le prossime milestone.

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

## Struttura

```
main.go               avvio dell'applicazione Wails, finestre e servizi
internal/domain       modello di dominio
internal/services     API esposta al frontend (binding TypeScript generati)
internal/store        persistenza SQLite del file .soniae, con migrazioni e FTS5
internal/appconfig    configurazione dell'app fuori dal progetto (progetti recenti)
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
