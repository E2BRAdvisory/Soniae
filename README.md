# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M4 completata (frontend MVP): l'MVP è utilizzabile.** Crei un progetto `.soniae`, scrivi le scene in un editor Markdown con salvataggio automatico, generi con un modello locale (o OpenAI-compatible) e accetti il testo: la proposta AI arriva in streaming, non tocca mai la tua bozza e diventa una nuova revisione. Albero, Story Bible, Inspector e Model Matrix sono nell'interfaccia (la ricerca full-text esiste nel backend, la sua interfaccia arriva con M6); le chiavi API stanno nel keyring di sistema. Non ancora disponibili: Reviewer e Auto-Refine, il diff a blocchi, i provider Anthropic e Gemini (registrabili ma non collegabili). Vedi [la verifica dell'MVP](docs/verifica-mvp.md).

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

## Primi passi

1. Avvia l'app: `task dev` (o apri il pacchetto di `task package`). Serve un modello locale, per esempio con [Ollama](https://ollama.com) in esecuzione.
2. Apri la **Model Matrix** (menu Finestra, Cmd/Ctrl+Maiusc+M). Aggiungi un provider con il preset **Ollama** e premi «Scopri modelli».
3. Assegna un modello al ruolo **Writer**. Per i modelli locali con thinking imposta lo «Sforzo di ragionamento» a `none`.
4. Nella finestra principale scegli **Nuovo progetto** (anche dal menu File) e dai un titolo.
5. Crea un atto, un capitolo e una scena dal Navigator.
6. Nell'Inspector scrivi il **beat** della scena: ciò che deve accadere.
7. Premi **Genera**: la proposta arriva in streaming e la tua bozza resta in sola lettura. Puoi fermarla con «Stop» o ripetere con «Rigenera».
8. Premi **Accetta proposta** per portarla nell'editor (la tua versione precedente resta tra le revisioni) oppure «Scarta».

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
- [Verifica dell'MVP](docs/verifica-mvp.md)
