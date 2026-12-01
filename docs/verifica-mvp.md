# Verifica dell'MVP (M4), di M4e, di M5, resilienza di M10 e da eseguire per M6–M9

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

## M4e: allineamento ai diagrammi (E2E eseguito il 2026-11-30)

La milestone M4e (ADR 0014–0017 e l'emendamento di ADR 0009, tutti in stato «Proposta») cambia il Writer e la finestra principale: testo parziale all'annullamento, budget del packer con le schede mai tagliate, beat bar, status bar e Navigator con la Story Bible. L'E2E con la UI reale contro Ollama è stato eseguito con lo stesso metodo di sopra (`go build -tags server`, Playwright nello scratchpad, `HOME` temporanea). **I passi 1–8 sono andati a buon fine**, con le eccezioni e i difetti indicati sotto.

Differenze rispetto al primo E2E: il modello è `openbmb/minicpm5-2b` (`gemma3:1b` non era presente), con Writer a ragionamento `none` e al massimo 800 token in uscita.

| Passo | Esito |
| --- | --- |
| 1. Schede e conteggi nel Navigator | Schede create via binding (non dall'interfaccia), per aggirare il difetto di layout descritto sotto. Conteggi: Personaggi 1, Luoghi 1 |
| 2. Tag sulla scena | Chip e «BEAT SCENA 1.1» nella beat bar. Autosave a 3258 ms |
| 3. «Genera» | «Write + Review» (2 istanze), «Diff v1/v2» ed «Export» disabilitati (all'epoca; «Export» è attivo dalla M9) |
| 4. «Stop» a metà | Testo di 243 caratteri; da «Stop» a «Parziale» in 126 ms, circa 51 token/s. «Accetta» porta a v1 Umano (16 parole), v2 `writer_ai` (34), v3 Umano (34) |
| 5. Status bar | Mostra il modello del Writer; «Salvato» avanza da 0 s a 4 s |
| 6. Badge del Navigator | Passa da «○ Bozza» a «● OK». Vedi il rilievo sull'approvazione sotto |
| 7. `context_overflow` | Con finestra di 1024 token compare con il nuovo suggerimento, in 64 ms |
| 8. Chiusura e riapertura | Testo identico. `-wal` presente solo a progetto aperto, mai `-shm` |
| Console e rete | Nessun errore in console, nessuna richiesta di rete esterna |

### Rilievi dell'E2E M4e

- **Approvazione senza revisione.** Nel passo 6 l'approvazione non ha creato alcuna revisione. [ADR 0016](adr/0016-approve-scene-e-summarizer.md) prevede una snapshot `human` del testo approvato e il dialog di approvazione la promette. Nell'E2E di M5 la snapshot `human` è stata creata (passo 4): il rilievo è superato.
- **Difetto di layout, corretto e riverificato in M5.** Nelle viste Story Bible, Progetto e Focus l'area `main` aveva larghezza 0 per l'auto-placement del grid. La correzione, con `gridColumn` espliciti in `frontend/src/app/MainStudio.tsx`, è successiva all'E2E di M4e e **è stata riverificata con l'app in esecuzione nell'E2E di M5** (passo 0). Per questo le schede del passo 1 di M4e furono create via binding.

Avvio e memoria sono nella [baseline](baseline-prestazioni.md#misura-m4e). Il layout e l'approvazione sono stati riverificati nell'E2E di M5 (passi 0 e 4 della [sezione seguente](#m5-reviewer-auto-refine-e-summarizer-e2e-eseguito-il-2026-11-30)).

## M5: Reviewer, Auto-Refine e Summarizer (E2E eseguito il 2026-11-30)

L'E2E è stato eseguito con lo stesso metodo di sopra (`go build -tags server`, Playwright nello scratchpad, `HOME` temporanea, UI reale). Il modello è `openbmb/minicpm5-2b` per tutti e tre i ruoli, con ragionamento `none` e al massimo 800 token in uscita per il Writer, 1500 per il Reviewer e 800 per il Summarizer. **I passi 0–7 sono andati a buon fine**; un difetto (chiamate annidate nel retry) è stato trovato e corretto durante la prova, e restano quattro osservazioni aperte.

| Passo | Esito |
| --- | --- |
| 0. Layout riverificato | `main` larga 1500 px in Story Bible, Progetto e Focus. Le schede sono state create dall'interfaccia, non più via binding |
| 1. «Write + Review» | 69,8 s in tutto. Fasi: Avvio 0,05 s, Scrittura 0,17 s, Revisione 11 s, Completato a 69 s. Stato della scena: bozza, in revisione, da rivedere. Report: 5,5/10, «Da migliorare», sotto-punteggi 6/8/7/8, 5 avvisi di continuità |
| 2. Auto-Refine, soglia 9,5, al massimo 2 giri | Revisione 1/3, Riscrittura 1/2, … Revisione 3/3. Revisioni v4 `writer_ai`, v5 e v6 `refine_ai`. Punteggi 9, 7,5 e 8,2. Il massimo di giri è rispettato |
| 3. Evidenziazione dei passi citati | Prima dell'accettazione compare l'avviso «passo non trovato». Dopo, 11 citazioni trovate; «evidenzia tutto» ne segna 8. La bozza resta invariata |
| 4. Approvazione | Snapshot `human` creata, scena `approved`, riassunti della scena e del capitolo, 13 fatti estratti. Riaprire la scena azzera i riassunti |
| 5. Seconda scena | Il prompt contiene `<riassunto scena>`, la scheda collegata, `scena_precedente` e il beat. I riassunti dei capitoli precedenti non sono stati esercitati |
| 6. JSON non valido (tramite proxy) | `review_invalid_json`; il testo del Writer è salvato, nessun report; la UI mostra «Accetta» e «Scarta» |
| 7. Chiusura e riapertura | Revisioni, report, stati e riassunti identici. `-wal` presente solo a progetto aperto |

### Difetto trovato e corretto: retry annidati

Nel passo 6 il proxy ha contato **4 chiamate** al modello per una sola risposta non valida: il driver ritentava una volta e il motore, sopra, ancora una volta. Ora il Reviewer e il Summarizer non ritentano più sopra il driver: al massimo 2 chiamate per JSON non valido a livello di driver. Il motore ritenta una sola volta solo quando il JSON è valido ma non supera la validazione dello schema ([ADR 0014](adr/0014-estensione-review-report.md#retry-del-json-non-valido)). La correzione è successiva alla prova e **non è stata ripetuta con il proxy**: la copre il codice in `internal/engine/reviewer.go` e `summarizer.go`.

### Osservazioni aperte dell'E2E M5

- **Auto-Refine: proposta finale.** La proposta finale è l'ultima iterazione, non la migliore (nel passo 2: 9, poi 7,5, poi 8,2). Da decidere, con un ADR, se proporre la migliore.
- **Approvare un testo troncato.** Si può approvare un testo `truncated` senza alcun avviso.
- **Inspector dopo la riapertura.** Mostra il report più recente, non quello della revisione approvata.
- **Modelli piccoli.** Un modello da 2 miliardi di parametri produce falsi avvisi di continuità: il giudizio del Revisore va letto con questo limite.

## M6–M8: da verificare

**Nessun esito è stato registrato.** M6, M7 e M8 sono nel codice (non committato) e coperti da test automatici (`task ci`), ma l'E2E con la UI reale non è stato eseguito. Questa è la lista dei passi, con lo stesso metodo delle sezioni precedenti (`go build -tags server`, Playwright nello scratchpad, `HOME` temporanea, Ollama locale). I passi 8 e 9 non rientrano in quel metodo: il passo 8 usa chiavi reali e parte solo su richiesta esplicita dell'utente, il passo 9 richiede la finestra desktop Wails.

| Passo | Cosa fare | Esito atteso da confermare |
| --- | --- | --- |
| 1. Diff parziale | Scena con testo dell'autore su più paragrafi; «Genera». A job concluso nella proposta, rifiuta un blocco e accettane un altro, poi «Applica selezione» | Il testo risultante ha solo i blocchi accettati; i rifiutati restano come scritti; nasce una revisione `human` attiva e la bozza coincide. «Accetta proposta» accetta ancora tutto. Un modello che separa i paragrafi con un solo a capo non collassa in un blocco |
| 2. Concorrenza del diff | Con la proposta aperta, cambia la bozza o la revisione attiva da un'altra via (per esempio chiamando il binding `SaveDraft` o `SnapshotScene` via HTTP) e premi «Applica selezione» | `stale_base`: la scena si ricarica, niente è sovrascritto |
| 3. Ripristino | Nell'Inspector, «Ripristina» una versione vecchia. Variante: scrivi nell'editor senza «Salva versione» e ripristina | Nasce una nuova revisione `human` attiva con il testo vecchio; nella variante, prima una revisione col testo non salvato. Bozza ed editor aggiornati. Con un job in corso: `scene_busy` |
| 4. Cronologia | Controlla autore, modello e punteggio del Revisore sulle righe; anteprima e «Confronta con l'attiva» | Il punteggio c'è solo per le revisioni giudicate dal Reviewer |
| 5. Diff v1/v2 | «Diff v1/v2» nella barra in alto, in modalità fianco a fianco e in linea; confronto tra due revisioni qualsiasi | Sola lettura; parole aggiunte e rimosse distinte anche senza colore; apostrofi italiani (`l'uomo`) non spezzano la parola |
| 6. Ricerca | Cmd/Ctrl+Maiusc+F e la lente in alto, da ogni vista; parola con accento, senza accento, prefisso, titolo di scena | Estratti con i termini evidenziati, frecce e Invio, salto alla scena giusta, Esc chiude |
| 7. Model Matrix: consumo | Dopo una generazione con Reviewer e un'approvazione, apri la Model Matrix | Consumo per ruolo, provider e modello che cresce a ogni chiamata (evento `soniae:usage`); periodi sessione, 24 ore e tutto; stato e latenza dei provider (`CheckProviders`) con Ollama acceso e spento; «Prova il prompt di critica» senza progetto aperto |
| 8. Anthropic e Gemini reali | **Solo su richiesta esplicita dell'utente, con sue chiavi.** Per ciascun provider: chiave nel keyring, «Scopri modelli», «Prova connessione», Writer, Reviewer (JSON via tool o schema) e Summarizer, Auto-Refine con due giri, ragionamento con budget | Streaming, JSON valido, `CountTokens` coerente col consumo riportato, token letti e scritti in cache visibili nella Model Matrix dalla seconda passata. Da annotare con modello e data: finestre di contesto, soglie di cache di Gemini, rifiuto di parametri |
| 9. Focus, scorciatoie e tema su Wails reale | Nell'app desktop (non in modalità server): Focus da pulsante, menu Vista e Cmd/Ctrl+Maiusc+Invio, uscita con Esc; Cmd/Ctrl+Maiusc+F, +1, +2 e Cmd/Ctrl+/; menu Aiuto; Preferenze: tema chiaro, scuro e sistema, dimensione, larghezza, macchina da scrivere; riapertura dell'app; tema nella finestra Model Matrix | Ogni scorciatoia agisce una sola volta (la doppia consegna menu e WebView è scartata); le preferenze restano dopo il riavvio e valgono in entrambe le finestre; lo sfondo all'avvio segue il tema scelto senza lampo; Esc non esce dal Focus se un dialog è aperto; con «riduci movimento» attivo del sistema niente animazioni |
| 10. Tastiera e screen reader | Solo con Tab: «Vai all'editor», FocusBar, Navigator; con VoiceOver o equivalente l'annuncio «Modalità Focus attiva» | Ordine di tabulazione e annunci come descritti in [ADR 0019](adr/0019-focus-scorciatoie-preferenze-ui.md) |

Limiti noti prima della prova: i test dei provider cloud usano solo `httptest`; Cmd/Ctrl+Maiusc+1 e +2 non sono stati provati su Windows e Linux; il rendering dei token resta misurato solo in jsdom.

## M9: da verificare

**Nessun esito è stato registrato.** L'export (Markdown, DOCX ed EPUB 3, [ADR 0010](adr/0010-export.md)) è nel codice e coperto da test automatici, che controllano la struttura degli archivi. Restano da provare a mano, con un manoscritto reale (titoli di atto e di scena, corsivi, grassetti, citazioni ed elenchi):

| Passo | Cosa fare | Esito atteso da confermare |
| --- | --- | --- |
| 1. Word | Apri il `.docx` in Microsoft Word | Si apre senza avviso di riparazione; frontespizio, indice con collegamenti ai capitoli, titoli di atto, capitolo e scena, stacco di scena `* * *`, corsivi, grassetti e citazioni corretti |
| 2. Pages | Apri il `.docx` in Pages | Come sopra; i collegamenti dell'indice portano al capitolo |
| 3. Apple Books ed e-reader | Apri l'`.epub` in Apple Books e in almeno un altro e-reader | Il libro si apre; l'indice (documento di navigazione) è navigabile; titolo e autore nei metadati |
| 4. `epubcheck` | Esegui `epubcheck` sull'`.epub` | Nessun errore; `mimetype` primo e non compresso |
| 5. Scrittura | Esporta su un file già esistente, e in una cartella senza permessi | Il file esistente non viene toccato in caso di errore; l'errore è `io_error` |

## M10: resilienza (kill -9)

Prova eseguita il 2026-12-01 dal qa-engineer, con l'app compilata in modalità server (`go build -tags server`), `HOME` temporanea, binding chiamati via HTTP e un provider finto con streaming SSE (un token ogni 100 ms). L'obiettivo: dopo un `kill -9` il progetto si riapre senza perdite oltre al lavoro in volo.

| Prova | Esito |
| --- | --- |
| Autosave | 3 run: `kill -9` dopo 295–374 ms, con `SaveDraft` da circa 14 KB in ciclo continuo. La bozza riaperta coincide con l'**ultimo salvataggio confermato**, byte per byte e per versione. Si perde solo il salvataggio in volo. `integrity_check` e `foreign_key_check` risultano ok |
| Generazione | 3 run: `kill -9` a metà dello stream (1,1–1,4 s). La snapshot `human` c'è, la bozza è intatta, nessun job residuo. **Nessuna revisione `writer_ai`**: con `kill -9` il testo parziale si perde ([ADR 0015](adr/0015-macchina-stati-scena-partial-draft.md) copre solo gli annullamenti e le interruzioni gestite). Una nuova generazione dopo la riapertura riesce |

Non coperti dalla prova:

- `kill -9` durante le fasi `reviewing`, `refining` e durante il Summarizer.
- Lo spegnimento della macchina (la durabilità dipende dal disco e dal WAL, non provata).
- Il ritardo dell'autosave lato interfaccia (i 3 s di inattività): la prova chiama `SaveDraft` direttamente.

## Limiti

- **Dialog nativi non disponibili in modalità server:** il progetto è stato creato con il binding `ProjectService.CreateProject` via HTTP, non con «Nuovo progetto» e il selettore di file.
- **Nessuna prova con clic manuali nella finestra nativa.** Menu nativo, finestra Model Matrix come seconda finestra e sfondo per tema non sono stati provati.
- **Flusso di uscita coperto solo da test con binding simulati** (handshake dell'[ADR 0013](adr/0013-eventi-applicativi-menu-chiusura.md)), non dall'app in esecuzione.
- **M4e e M5:** modello diverso da quello del cancello MVP (`openbmb/minicpm5-2b`, un modello piccolo: la qualità del giudizio del Revisore non è rappresentativa). Nell'E2E di M5 i riassunti dei capitoli precedenti non sono stati esercitati e il retry corretto non è stato riprovato con il proxy.
- **Modelli piccoli:** `gemma3:1b-it-qat` a volte non mette a capo tra i paragrafi; il frontend lo ripara (`lib/paragraphs.ts`), ma la qualità del testo dipende dal modello.
- Il rendering dei token è misurato solo in jsdom ([baseline](baseline-prestazioni.md)).
- Il diff a blocchi non era disponibile durante questi E2E (è arrivato con M6): «Accetta» sostituiva la bozza con l'intera proposta. Per il diff e il ripristino vedi la sezione seguente.
