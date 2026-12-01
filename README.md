# Soniae

Studio editoriale desktop **local-first** per scrivere opere narrative lunghe orchestrando più LLM, locali o cloud con chiavi proprie (BYOK), nei ruoli di **Writer**, **Reviewer** e **Summarizer**.

> Stato: **M4 completata (frontend MVP): l'MVP è utilizzabile. M4e, M5 (Revisore, Auto-Refine, Sintetizzatore), M6 (diff e versioni), M7 (Anthropic, Gemini, consumo di token) e M8 (Focus, scorciatoie, preferenze) sono nel codice; l'E2E con la UI reale di M6–M8 è ancora da eseguire.** Crei un progetto `.soniae`, scrivi le scene in un editor Markdown con salvataggio automatico, generi con un modello locale (o OpenAI-compatible) e accetti il testo: la proposta AI arriva in streaming, non tocca mai la tua bozza e diventa una nuova revisione. Albero, Story Bible, Inspector e Model Matrix sono nell'interfaccia (la ricerca nel manoscritto è nell'interfaccia: Cmd/Ctrl+Maiusc+F); le chiavi API stanno nel keyring di sistema. Se interrompi una generazione con «Stop», il testo già scritto diventa una proposta parziale. Con «Write + Review» il Revisore giudica il testo (con «Auto-Refine» il Writer riscrive finché il punteggio supera la soglia, al massimo 3 cicli) e «Approva & Aggiorna Rolling Summary» aggiorna i riassunti che alimentano il contesto. Il diff a blocchi tra il tuo testo e la proposta, la cronologia delle versioni con ripristino e i provider Anthropic e Gemini (provati solo con server simulati) sono disponibili. Non ancora disponibili: l'export. Vedi [la verifica dell'MVP](docs/verifica-mvp.md).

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

I provider, la matrice dei ruoli e le preferenze dell'interfaccia (campo `ui`) sono in `config.json` nella cartella di configurazione dell'app (`Soniae` dentro la cartella utente del sistema). La Model Matrix ha i preset **Anthropic** e **Google Gemini**: la chiave si inserisce lì e va nel keyring. Le chiavi API stanno **solo nel keyring del sistema** (service `soniae`): non sono mai nel file `.soniae`. Su Linux serve un Secret Service (gnome-keyring o KWallet); senza, la chiave non si salva e non c'è alcun ripiego in chiaro. Per i modelli locali con thinking conviene impostare lo sforzo di ragionamento a `none` ([ADR 0012](docs/adr/0012-reasoning-e-adattamento-parametri.md)).

I test non usano mai LLM reali. Facoltativo, con un Ollama in esecuzione:

```sh
SONIAE_OLLAMA_MODEL=gemma3:1b-it-qat task test-ollama   # SONIAE_OLLAMA_URL, se serve, vale http://localhost:11434/v1 di default
```

## Layout della finestra principale

- **Barra in alto:** «Progetto: nome.soniae», le viste (Manoscritto, Story Bible, Progetto), Focus e Model Matrix. «Diff v1/v2» confronta le ultime due versioni della scena; «Export» è visibile ma disabilitato (arriva con M9). Ci sono anche la ricerca, le Preferenze (tema, tipografia dell'editor) e le Scorciatoie da tastiera (Cmd/Ctrl+/).
- **Navigator** (a sinistra): atti, capitoli e scene con icona e badge di stato (● OK, ◐ Rev, ○ Bozza) e, sotto, la sezione **Story Bible** con le schede per categoria.
- **Editor** (al centro): sopra, la barra del beat con «BEAT SCENA a.b», le schede collegate, «Genera»/Stop e «Write + Review» con l'opzione «Auto-Refine».
- **Inspector** (a destra): beat, stato, schede collegate e cronologia delle revisioni (anteprima, confronto, ripristino), più il rapporto del Revisore e «Approva & Aggiorna Rolling Summary».
- **Barra di stato** (in fondo): parole della scena e del libro, modelli del Writer e del Reviewer, «Salvato Xs fa».

Decisione in [ADR 0017](docs/adr/0017-layout-main-studio-wireframe.md) (proposta).

## Struttura

```
main.go               avvio dell'applicazione Wails, finestre e servizi
internal/domain       modello di dominio
internal/services     API esposta al frontend (binding TypeScript generati)
internal/store        persistenza SQLite del file .soniae, con migrazioni e FTS5
internal/appconfig    configurazione dell'app fuori dal progetto (provider, ruoli, progetti recenti)
internal/keyring      chiavi API nel keyring del sistema
internal/llm          driver dei provider (OpenAI-compatible, Anthropic, Gemini), registro dei ruoli, SSE
internal/engine       pipeline Writer, Reviewer e Summarizer: context packer, prompt, batching degli eventi, schemi JSON
frontend/             React 19 + TypeScript + Vite + MUI
frontend/src/bindings binding generati con "task gen" (non si modificano a mano)
build/                configurazione e asset di packaging per macOS, Windows e Linux
docs/adr/             decisioni architetturali
Context/              specifica e diagrammi di riferimento (sola lettura)
```

## Documentazione

- [Specifica](Context/Specifiche.md)
- [Decisioni architetturali (ADR)](docs/adr/README.md)
- [Contratto dei servizi per il frontend](docs/contratto-servizi.md)
- [Changelog](CHANGELOG.md)
- [Baseline delle prestazioni](docs/baseline-prestazioni.md)
- [Verifica dell'MVP](docs/verifica-mvp.md)
