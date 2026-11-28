# Verifica dell'MVP (M4)

Il cancello MVP del piano: un autore crea un progetto, scrive una scena, genera con un modello locale e accetta il testo. Questa pagina riporta come è stato verificato e con quale esito (2026-11-28), e che cosa non è stato provato.

## Metodo

- L'app è compilata in **modalità server di Wails** (`go build -tags server`): invece della finestra nativa serve l'interfaccia in HTTP su `localhost:8080`. La `HOME` è isolata, così configurazione, recenti e portachiavi di prova non toccano quelli reali.
- L'interfaccia reale è pilotata con **Playwright** (`playwright-core` con il Chrome di sistema), contro un **Ollama locale** con il modello `gemma3:1b-it-qat`.
- Nessun mock: i binding chiamano il backend Go vero, che chiama Ollama.

## Passi e esiti del secondo giro (versione corretta)

| Passo | Esito |
| --- | --- |
| Model Matrix: preset Ollama, «Scopri modelli» | 835 ms; trovato `gemma3:1b-it-qat`, contesto 32768 |
| «Prova connessione» | Tempo al primo token 1349 ms |
| Scrittura nell'editor | Autosave: «Salvato» a +3,2 s dall'ultimo tasto |
| «Genera» | Bozza in sola lettura, testo in streaming |
| «Stop» | Fermo in 52 ms, nessuna proposta salvata |
| «Rigenera» | Completata in 5,26 s: circa 392 token, circa 79 token/s. Nel primo giro circa 194 aggiornamenti dello streaming, circa uno ogni 25 ms |
| «Accetta» | Editor aggiornato; revisioni: v1 Umano, v2 AI, v3 Umano attiva |
| Chiusura e riapertura dai recenti | Testo identico |
| File del progetto | `-wal` presente solo a progetto aperto, mai `-shm` ([ADR 0002](adr/0002-file-soniae-wal.md)) |
| Console del browser | Nessun errore al boot |

## Primo giro

Stesso esito, con quattro difetti minori trovati e poi corretti:

- la conferma «Provider salvato» spariva subito;
- l'elenco delle revisioni non si aggiornava durante la generazione;
- il titolo della scena era troncato dai badge;
- i paragrafi andavano persi (il modello separava con un solo a capo: vedi [ADR 0003](adr/0003-editor.md)).

I tre rilievi di gravità media della revisione di M4 sono corretti nei commit `ccb4da7` (l'app resta aperta se il frontend non riesce a salvare all'uscita) ed `e69a829` (nessuna perdita di testo all'uscita, al ricaricamento e con moduli non salvati).

## Limiti

- **Dialog nativi non disponibili in modalità server:** il progetto è stato creato con il binding `ProjectService.CreateProject` via HTTP, non con «Nuovo progetto» e il selettore di file.
- **Nessuna prova con clic manuali nella finestra nativa.** Menu nativo, finestra Model Matrix come seconda finestra e sfondo per tema non sono stati provati.
- **Flusso di uscita coperto solo da test con binding simulati** (handshake dell'[ADR 0013](adr/0013-eventi-applicativi-menu-chiusura.md)), non dall'app in esecuzione.
- **Modelli piccoli:** `gemma3:1b-it-qat` a volte non mette a capo tra i paragrafi; il frontend lo ripara (`lib/paragraphs.ts`), ma la qualità del testo dipende dal modello.
- Il rendering dei token è misurato solo in jsdom ([baseline](baseline-prestazioni.md)).
- Reviewer, Auto-Refine e diff a blocchi non sono ancora disponibili (il diff è previsto in M6): «Accetta» sostituisce la bozza con l'intera proposta.
