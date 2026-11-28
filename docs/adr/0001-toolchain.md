# ADR 0001 — Toolchain

| Campo | Valore |
| --- | --- |
| Stato | Accettata (verificata dagli spike M0) |
| Data | 2026-11-28 |
| Requisiti interessati | TR-01, NFR (distribuzione) |
| Devia dalla specifica? | No: precisa le versioni di TR-01 |

## Contesto

TR-01 indica Wails v3 su Go 1.26 e TypeScript 5. In M0 servono versioni esatte e ripetibili per scaffolding, CI e pacchetto.

## Decisione

- `go.mod` dichiara `go 1.26.0`. Si compila con Go 1.26 o successivo: in M0 è stato usato Go 1.27.4 (gvm, pkgset `go1.27.4/global`).
- Wails v3.1.0 è fissato e installato con `go install`. `wails3 doctor` non segnala problemi.
- `wails3` (v3.1.0) e `golangci-lint` (v2.15.0) sono fissati nel `Taskfile.yml` (`WAILS_VERSION`, `GOLANGCI_LINT_VERSION`). Il task `tools`, dipendenza dei task che li usano, li installa con `go install` in `.tools/bin` (ignorata da git), e il Taskfile mette quella cartella in testa al `PATH`. `.taskrc.yml` attiva l'esperimento `ENV_PRECEDENCE` di Task: senza, il `PATH` del sistema vince su quello del Taskfile.
- Template: il template TypeScript di `wails3 init` si chiama `react` (non `react-ts`). Il modulo è `github.com/efremropelato/soniae`, il product id `com.efremropelato.soniae`. Sono state rimosse le parti android, ios e docker: l'app è solo desktop.
- Strumenti: Node 24.11.1, Yarn 4.18.1 (`nodeLinker: node-modules`), Task 3.54, golangci-lint 2.15.0.
- Dipendenze frontend effettive (da `yarn.lock`): React 19.3.1, MUI 9.6.0, `@milkdown/crepe` 7.23.0, Zustand 5.1.0, Vite 8.3.8, TypeScript 5.9.3, vitest 5.1.2, eslint 10.15, prettier 3.10.1, `@wailsio/runtime` 3.1.0.
- `.yarnrc.yml` imposta `npmMinimalAgeGate` a 4320 minuti (3 giorni): versioni più recenti, come Crepe 7.23.1 e Vite 8.4, restano in quarantena finché non maturano.
- Binding TypeScript in `frontend/src/bindings` (TR-02), non nel default `frontend/bindings`: flag `-d frontend/src/bindings` nei Taskfile (task `gen` e `generate:bindings` in `build/Taskfile.yml`) e plugin Vite `wails("./src/bindings")`. Si usa `-i` per le interfacce TS.
- Nel `Taskfile.yml` i pacchetti Go sono `. ./internal/...` e mai `./...`, perché `frontend/node_modules` contiene un pacchetto Go (`flatted`). Il task `ensure-dist` crea un `frontend/dist/index.html` segnaposto perché `main.go` incorpora `frontend/dist` con `go:embed`. Su macOS `CGO_LDFLAGS=-Wl,-w` silenzia i warning del linker con `-race`.

## Alternative considerate

- Fissare Go 1.27 in `go.mod`: esclude chi ha solo la 1.26, senza vantaggi per ora.
- Lasciare i binding in `frontend/bindings`: contraddice TR-02.
- Yarn con PnP o npm: scartati a favore di `node-modules`, più compatibile con gli strumenti.

## Conseguenze

- Il default di gvm è go1.24.12. Con `GOTOOLCHAIN=auto` il comando `go` passa da solo alla toolchain 1.26 richiesta, e i tool fissati non dipendono dal pkgset attivo: prima di questa scelta `task` falliva con `"wails3": executable file not found in $PATH` quando la shell usava go1.24.12.
- La quarantena delle dipendenze ritarda gli aggiornamenti di qualche giorno, per scelta.
- Firma e notarizzazione del pacchetto restano da decidere (M10).

## Verifica (spike M0)

`task package` su macOS arm64 produce `bin/soniae.app` (10 MB), firmato ad hoc (`codesign --verify --deep --strict` ok). L'`Info.plist` ha `CFBundleName` Soniae, id `com.efremropelato.soniae`, versione 0.1.0. `task ci` è verde. Il repository ignora `.claude` e `CLAUDE.md` per scelta dell'utente.
