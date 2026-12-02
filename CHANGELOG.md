# Changelog

Tutte le modifiche rilevanti di Soniae sono registrate qui. Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/) e il progetto adotta il [versionamento semantico](https://semver.org/lang/it/).

## [Non rilasciato]

## [1.1.2] - 2026-12-02

### Modificato

- Workflow di rilascio: non esegue più `task ci` e costruisce direttamente i pacchetti; i controlli di `task ci` restano da eseguire in locale prima di ogni commit.

## [1.1.1] - 2026-12-02

### Corretto

- Workflow di rilascio: la release in bozza viene creata anche se una piattaforma non è stata compilata, per esempio perché GitHub non ha assegnato un runner macOS arm64 per mancanza di capacità. La bozza contiene i pacchetti riusciti e le sue note elencano le piattaforme mancanti; con «Re-run failed jobs» la piattaforma mancante si aggiunge alla stessa bozza e le note si aggiornano. Due esecuzioni sullo stesso tag non si sovrappongono più.

## [1.1.0] - 2026-12-02

### Aggiunto

- **Identità visiva** ([ADR 0020](docs/adr/0020-identita-visiva.md), brand kit in `docs/brand`). Payoff: «Stories, thoughtfully crafted.»
- Nuova icona dell'app per macOS, Windows e Linux (libro aperto, pennino e staffa Writer ↔ Reviewer su navy), con icona del documento e sfondo dell'installer DMG rinnovati; il pacchetto Linux installa l'icona a 128, 256 e 512 px e in SVG.
- Favicon e icone web, con la variante per il tema scuro.
- Il simbolo compare nella schermata iniziale, insieme ai due payoff, nella barra in alto e nella Model Matrix. Il pannello «Informazioni su Soniae» mostra l'icona e il payoff; i payoff sono letti in inglese dagli screen reader.

### Modificato

- Tema dell'interfaccia sulla palette del marchio: tema chiaro su bianco pergamena con testo e pulsanti navy, tema scuro su navy con accenti ambra e corallo. Tutti i colori di testo raggiungono il contrasto WCAG AA (4,5:1), verificato da un test.
- Tipografia inclusa nell'app, uguale su tutti i sistemi e senza rete: Inter per l'interfaccia, Source Serif 4 per il testo dell'editor e i titoli.
- Evidenziazione delle citazioni del Revisore e dei risultati della ricerca in ambra; il bordo dei blocchi modificati nel diff è ambra.
- Pulsanti e schede senza maiuscolo forzato.

## [1.0.0] - 2026-12-01

### Aggiunto

- **M10, prestazioni, resilienza e rilascio 1.0.**
- Export: Soniae non sovrascrive più un file esistente senza chiedere. Compare «Il file … esiste già. Sostituirlo?» e il file sostituito mantiene i permessi; senza conferma l'errore è `file_exists` e il file resta com'era.
- Export Markdown: i titoli scritti dentro le scene sono abbassati come negli altri formati (al massimo H6), quelli sottolineati diventano titoli con `#`, il codice non è toccato e un blocco di codice lasciato aperto è chiuso a fine scena.
- Export Word: gli elenchi mantengono il punto o il numero; l'EPUB è più compatibile con i lettori rigorosi (voce `mimetype` con versione minima 20).
- La proposta in streaming riparte da zero quando il nuovo testo non continua quello già mostrato.
- Se un pezzo di interfaccia caricato al bisogno non si scarica (per esempio per un errore di rete), compare un messaggio con il pulsante «Riprova», che ricarica l'app, invece di una finestra vuota.
- Workflow GitHub: Node 24 e nomi degli artefatti ripuliti dai caratteri non validi (per esempio le `/` dei nomi di ramo).
- Test più stabili: tempo massimo di 15 s per test del frontend; i test di prestazioni di `miniMarkdown` e della proposta misurano il tempo di CPU, non quello d'orologio.
- Versione 1.0.0: l'app, i pacchetti e il frontend portano lo stesso numero di versione.
- Avvio e interfaccia più leggeri: la finestra principale, la Model Matrix, la Story Bible, la vista Progetto e i dialog (ricerca, esportazione, confronto tra versioni, scorciatoie, preferenze) si caricano solo quando servono, con un piccolo indicatore di caricamento. Il codice JavaScript iniziale della finestra principale con un progetto aperto passa da 866 kB (261 kB compressi) a 741 kB (241 kB); senza progetto è 479 kB (158 kB compressi). Misure e metodo in `docs/baseline-prestazioni.md`.
- Streaming della proposta più fluido sui testi lunghi: a ogni lotto si aggiorna solo il paragrafo in corso, non l'intera proposta.
- Misure aggiornate: la RAM del processo a riposo è tra 88 e 108 MiB (soglia 120 MB). Il primo avvio dopo una nuova compilazione supera ancora i 600 ms (841 ms), quelli successivi stanno tra 266 e 329 ms; la definizione della metrica di memoria resta aperta.
- Resilienza: provando con `kill -9` durante il salvataggio automatico e durante una generazione, il progetto si riapre con l'ultimo salvataggio confermato e senza danni al file; si perde solo il salvataggio in volo. Un `kill -9` a metà generazione non lascia la proposta parziale (la conservano solo «Stop» e le interruzioni gestite). Esiti e limiti in `docs/verifica-mvp.md`.
- Integrazione continua e rilascio: un workflow GitHub esegue `task ci` su macOS e Linux a ogni push su `main` e a ogni pull request; un secondo costruisce i pacchetti per macOS (Apple Silicon), Windows (installer) e Linux (AppImage e `.deb`) e, per un tag `vX.Y.Z`, prepara una release GitHub in bozza. Il pacchetto macOS ha solo la firma ad hoc: non è firmato con un Developer ID né notarizzato, quindi al primo avvio serve aprirlo dal menu contestuale (vedi la guida).
- Guida utente in italiano (`docs/guida-utente.md`): installazione, primo progetto, provider locali e cloud, ruoli, generazione e revisione, diff, cronologia, approvazione, export e privacy.
- **M9, export del manoscritto (provato con test automatici; apertura in Word, Pages, e-reader e `epubcheck` ancora da verificare a mano, vedi `docs/verifica-mvp.md`).**
- «Export» nella barra in alto (ora attivo) o Cmd/Ctrl+Maiusc+E apre «Esporta manoscritto». Scegli il formato (Markdown, Word `.docx` o EPUB 3), gli stati delle scene da includere (Bozza, In revisione, Da rivedere, Approvata), se stampare i titoli delle scene e degli atti, e facoltativamente autore e sottotitolo per il frontespizio.
- Il file ha frontespizio, indice, parti (gli atti), capitoli e scene. Senza titoli di scena, le scene di un capitolo sono separate da `* * *`. Il DOCX ha un indice con collegamenti ai capitoli ma senza numeri di pagina; l'EPUB ha il suo indice di navigazione. La lingua del documento è sempre l'italiano.
- Il testo esportato è quello che vedi nell'editor (la bozza), non l'ultima versione salvata con «Salva versione»: prima dell'esportazione Soniae salva la scena aperta e, se non ci riesce, non esporta. Le scene vuote e i capitoli rimasti senza scene sono saltati; se non resta niente, l'errore è «nothing_to_export».
- Sono mantenuti titoli, paragrafi, corsivo, grassetto, citazioni, elenchi e separatori. Tabelle, immagini, codice e HTML diventano testo semplice.
- «Scegli…» apre il dialog nativo di salvataggio con il filtro del formato; puoi anche scrivere il percorso a mano. L'estensione del formato è sempre aggiunta se manca, quindi non si può sovrascrivere per errore il file `.soniae` aperto. La scrittura è atomica: se fallisce (errore `io_error`) un file già esistente resta com'era.
- **M8, Focus e rifiniture dell'editor (provate con test; da verificare nell'app desktop reale, vedi `docs/verifica-mvp.md`).**
- Modalità Focus (pulsante «Focus», menu Vista, Cmd/Ctrl+Maiusc+Invio): resta solo il testo della scena e gli altri paragrafi sono attenuati rispetto a quello in cui scrivi. Si esce con Esc, con «Esci da Focus» o con la stessa scorciatoia. In alto a destra una piccola barra mostra le parole e, se serve, un errore di salvataggio o il motivo per cui «Genera» non è partito. Serve una scena aperta nella vista Manoscritto.
- Scorciatoie da tastiera: Cmd/Ctrl+Maiusc+F cerca nel manoscritto, Cmd/Ctrl+Maiusc+1 e +2 mostrano o nascondono Navigator e Inspector, Cmd/Ctrl+/ apre l'elenco delle scorciatoie (anche dal menu Aiuto), Cmd/Ctrl+Invio genera la bozza. Il menu Vista ha le voci corrispondenti. Un dialog «Scorciatoie da tastiera» le elenca, con anche formattazione e tasti del Navigator.
- Preferenze dell'interfaccia (pulsante «Preferenze»): tema chiaro, scuro o del sistema, dimensione del testo dell'editor (14–24 px), larghezza della colonna (600–1000 px) e modalità macchina da scrivere (la riga del cursore resta a metà altezza), con anteprima. Le preferenze sono nella configurazione dell'app, valgono per tutte le finestre e il colore di sfondo all'avvio le segue.
- Accessibilità: link «Vai all'editor» come primo elemento raggiungibile con Tab, annuncio per gli screen reader quando il Focus si attiva o si disattiva e nessuna animazione se il sistema chiede di ridurre il movimento.
- **M7, Anthropic, Gemini e consumo di token (provati solo con server simulati: nessuna prova con chiavi reali).**
- I provider Anthropic e Gemini sono collegabili: preset nella Model Matrix, elenco dei modelli, prova della connessione, e utilizzabili per tutti e tre i ruoli. La chiave resta nel portachiavi di sistema. Il ragionamento del ruolo vale come budget di token per Extended Thinking (Anthropic) e Thinking Budget (Gemini).
- Con Anthropic e Gemini le schede della Story Bible e le regole di stile (la parte che non cambia tra una generazione e l'altra) sono marcate per la cache del prompt, così le riscritture dell'Auto-Refine costano meno. Gemini crea una cache esplicita solo se quella parte è grande.
- Soniae chiede a questi due provider il conteggio esatto dei token del prompt finale e, se supera il budget, ricompone il contesto una volta con meno materiale. Se il conteggio non è disponibile, resta la stima. Il Revisore e il Sintetizzatore si fermano con `context_overflow` se il conteggio dice che il prompt non entra.
- La Model Matrix mostra per ogni provider se è raggiungibile e in quanti millisecondi (non consuma token) e il consumo per ruolo, provider e modello: chiamate, token in ingresso e in uscita, token letti e scritti in cache, tempo medio al primo token e durata. I valori si aggiornano a ogni chiamata, per la sessione, le ultime 24 ore o tutto il progetto, con l'elenco delle ultime chiamate.
- «Prova il prompt di critica» nella Model Matrix: incolli un brano (e, se vuoi, un beat) e il Revisore lo giudica con il modello che scegli, senza un progetto e senza salvare nulla.
- Il file di progetto guadagna colonne per il consumo (provider, token scritti in cache, durata): i progetti esistenti si aggiornano da soli alla prima apertura e le vecchie chiamate restano senza provider.
- **M6, versioni e diff.**
- Diff a blocchi tra il tuo testo e la proposta dell'AI: i paragrafi sono i blocchi, con le parole cambiate evidenziate (colore, sottolineatura o barratura), in linea o fianco a fianco. Accetti o rifiuti ogni blocco e «Applica selezione» crea la nuova versione con le tue scelte; i blocchi rifiutati restano come li avevi scritti. «Accetta proposta» accetta ancora tutto.
- Cronologia delle versioni nell'Inspector con autore, modello e punteggio del Revisore, anteprima, «Confronta con l'attiva» e «Ripristina». «Diff v1/v2» nella barra in alto confronta le ultime due versioni della scena.
- Ripristinare una versione non cancella niente: il suo testo diventa una nuova versione attiva. Se nella bozza c'è testo salvato in automatico ma mai salvato come versione, viene prima salvato come versione, così non si perde. Il ripristino è rifiutato se la scena ha una generazione in corso o se la versione attiva è cambiata nel frattempo.
- Ricerca nel manoscritto da qualunque vista (Cmd/Ctrl+Maiusc+F o la lente in alto): trova parole nei testi e nei titoli, mostra l'estratto e porta alla scena.
- **M5, Reviewer, Auto-Refine e Summarizer (provati end-to-end con l'interfaccia reale e un modello locale, vedi `docs/verifica-mvp.md`).** Le voci seguenti riguardano la revisione e il riassunto.
- «Write + Review» è attivo: dopo il Writer il Revisore giudica il testo e produce un rapporto con punteggio da 1 a 10, verdetto («Superata» o «Da migliorare», secondo la soglia del progetto), quattro sotto-punteggi (ritmo, dialoghi, coerenza, «show, don't tell»), avvisi di continuità legati alle schede della Story Bible, critiche di stile con citazione del passo e istruzioni di riscrittura. Il rapporto compare nell'Inspector Revisore e i passi citati si evidenziano nel testo. I rapporti restano nel progetto e si ritrovano dopo la riapertura.
- Con l'opzione «Auto-Refine», se il punteggio è sotto la soglia del progetto il Writer riscrive il testo seguendo le istruzioni del Revisore e il Revisore lo rigiudica, fino al numero massimo di cicli impostato (al massimo 3). Ogni riscrittura è una nuova revisione, non attiva: il tuo testo non viene mai toccato e scegli tu cosa accettare. All'inizio di ogni riscrittura la proposta in streaming riparte da zero.
- Lo stato della scena segue il lavoro: diventa «in revisione» quando parte il Revisore e «da rivedere» quando il lavoro ha prodotto una proposta, anche se è stato interrotto o è fallito.
- «Approva & Aggiorna Rolling Summary» approva la scena (salvando una versione del testo) e avvia il Sintetizzatore in background, che riassume la scena e rigenera il riassunto del capitolo. Il Writer riceve i riassunti dei capitoli precedenti e quelli delle scene già approvate del capitolo corrente. Le scene non approvate non entrano nel riassunto.
- Se riporti una scena fuori da «Approvata», o una nuova generazione la riporta a «da rivedere», il riassunto della scena e quello del suo capitolo vengono azzerati e si rifanno alla prossima approvazione.
- Se il Sintetizzatore fallisce, la scena resta approvata e il riassunto manca; l'approvazione non dipende da lui. I fatti che estrae dalla scena sono mostrati all'autore ma non sono salvati e non modificano la Story Bible.
- Il Revisore e il Sintetizzatore non tagliano mai il loro prompt: se testo, schede e rubrica non entrano nella finestra del modello, il lavoro si ferma con `context_overflow` prima di chiamare il provider.
- Se il Revisore o il Sintetizzatore non rispondono con il formato richiesto nemmeno dopo un secondo tentativo, l'errore è `review_invalid_json` o `summary_invalid_json`, con il suggerimento di usare un modello più capace. La proposta del Writer resta comunque salvata.
- Il Revisore e il Sintetizzatore non ritentano più sopra al secondo tentativo del driver: per una risposta non JSON le chiamate al modello sono al massimo 2 (prima potevano essere 4, con costo doppio). Se invece il JSON è valido ma non rispetta lo schema, Soniae ritenta una sola volta.
- La nota nelle impostazioni del progetto non dice più che il Revisore è inattivo: soglia e cicli valgono per «Write + Review» con Auto-Refine e i criteri pesati entrano nella rubrica del Revisore. Il campo dei paragrafi di contesto precisa che sono al massimo quelli impostati, entro circa 800 token.
- Con «Write + Review» il ruolo Revisore deve essere assegnato nella Model Matrix: se manca, il lavoro si ferma subito (`role_not_configured`), prima che il Writer consumi token.
- **M4e, allineamento ai diagrammi.** Le voci seguenti riguardano l'interfaccia e la generazione.
- Se interrompi una generazione con «Stop» (o il modello si ferma a metà), il testo già scritto non va più perso: compare come proposta parziale, con «Accetta proposta parziale» e «Scarta», e resta nella cronologia delle revisioni. Se il modello non aveva ancora scritto niente, non viene salvato nulla.
- Le schede della Story Bible collegate a una scena non vengono più escluse dal prompt per fare spazio. Soniae riserva sempre spazio all'output (i token massimi del Writer, oppure un quarto della finestra) e, se non entra tutto, toglie prima i riassunti dei capitoli più lontani, poi riduce la coda della scena precedente da 800 a 300 token e infine la toglie. Se le schede collegate bastano da sole a superare il budget, la generazione si ferma con `context_overflow` e il messaggio dice quanto occupano le schede.
- Il contesto della scena precedente è limitato a 800 token (al massimo il numero di paragrafi impostato nel progetto). I suggerimenti per `context_overflow` indicano ora di scollegare schede, ridurre i token di output o scegliere un modello con una finestra più ampia.
- Finestra principale ridisegnata come nel wireframe: barra in alto con «Progetto: nome.soniae» e i pulsanti «Diff v1/v2», «Export» e «Write + Review» visibili ma disabilitati all'epoca (il tooltip diceva in quale milestone arrivano; ora sono tutti attivi); barra del beat sopra l'editor, con il numero della scena, le schede collegate (un clic le apre), «Genera» e Stop; barra di stato in basso con parole della scena e del libro, modelli del Writer e del Reviewer e «Salvato Xs fa».
- Navigator con icone di stato (● approvata, ◐ in revisione, ○ bozza) e badge OK, Rev, Bozza, e una sezione Story Bible con il numero di schede per categoria: un clic apre la Story Bible filtrata.
- Il formato del report del Reviewer è definito (punteggio, verdetto, quattro sotto-punteggi, avvisi di continuità con gravità e citazione, critiche di stile, istruzioni di riscrittura). Il Revisore è attivo dalla M5 (vedi la voce M5).
- Nuovi ADR in stato «Proposta»: 0014 (report del Reviewer), 0015 (stati della scena e testo parziale), 0016 (approvazione della scena e Summarizer), 0017 (layout) e l'emendamento di 0009 (budget dei token).
- **M4, interfaccia editoriale (MVP).** Soniae ora si usa dall'interfaccia: si crea un progetto, si scrive, si genera con un modello locale e si accetta il testo. Le voci seguenti riguardano l'interfaccia.
- Schermata iniziale con «Nuovo progetto», «Apri» e l'elenco dei progetti recenti. Una finestra principale con tre pannelli: Navigator (atti, capitoli e scene, con creazione, rinomina, spostamento e stato), editor e Inspector.
- Editor Milkdown per la prosa con salvataggio automatico dopo 3 secondi di inattività, indicatore «Salvato», «Salva versione» e modalità Focus. Se la bozza è cambiata altrove, Soniae mostra il testo locale e quello salvato e lascia scegliere, senza sovrascrivere in silenzio.
- Inspector della scena: beat, schede della Story Bible collegate, stato e elenco delle revisioni (Umano, AI). Vista della Story Bible con schede e relazioni, e vista del progetto con metadati e impostazioni di pipeline.
- Generazione dall'editor: «Genera» avvia il Writer, il testo arriva in streaming in una vista «Proposta AI» e la tua bozza resta in sola lettura finché non scegli «Accetta proposta» o «Scarta». «Stop» interrompe, «Rigenera» ripete. Il testo dell'autore non viene mai sovrascritto: accettare crea una nuova versione. Se la scena è cambiata nel frattempo, la proposta non si può accettare e te lo dice. Il diff a blocchi non c'era ancora (arriva con M6).
- Model Matrix, in una finestra separata (menu Finestra, Cmd/Ctrl+Maiusc+M): provider con preset (per esempio Ollama), chiavi API nel portachiavi, «Scopri modelli», «Prova connessione» con il tempo al primo token e assegnazione dei modelli ai ruoli, con lo sforzo di ragionamento. Le modifiche si vedono subito nella finestra principale.
- Menu nativo in italiano (File, Modifica, Vista, Finestra) con le scorciatoie per nuovo progetto, apertura, salvataggio della versione e modalità Focus. Lo sfondo delle finestre segue il tema chiaro o scuro del sistema.
- Uscita senza perdere testo: prima di chiudere, Soniae salva la bozza. Se non ci riesce, l'app resta aperta e chiede «Esci comunque» o «Annulla». Anche aprire un altro progetto o chiuderlo con modifiche non salvate in un modulo chiede conferma. Se la finestra viene ricaricata, il progetto aperto e le generazioni in corso sono ripristinati.
- La verifica dell'MVP con un modello locale è descritta in `docs/verifica-mvp.md`; la misura di avvio e memoria di M4 è in `docs/baseline-prestazioni.md`.
- **M3, pipeline Writer (solo backend).** Il Writer genera una scena in streaming con un modello locale o OpenAI-compatible. L'interfaccia non c'è ancora: arriva con le prossime milestone. Le voci seguenti riguardano la generazione.
- Si può avviare la generazione di una scena (modalità Writer), seguirla in streaming, annullarla e consultare i lavori in corso e quelli appena conclusi. Le modalità con Reviewer e Auto-Refine non sono ancora disponibili e rispondono con un errore chiaro.
- Prima di generare, Soniae salva una versione del testo dell'autore. Il testo generato diventa una nuova revisione, non attiva: non sostituisce mai la bozza. Se il modello si ferma per il limite di token, la revisione è segnalata come troncata.
- Il contesto del prompt si adatta alla finestra del modello: Soniae usa solo le schede della Story Bible collegate alla scena, i riassunti dei capitoli precedenti e gli ultimi paragrafi della scena precedente. Se non entra tutto, taglia nell'ordine paragrafi più vecchi, riassunti, schede (cronologia, lore, luoghi, personaggi) e infine l'ultimo paragrafo (dalla M4e l'ordine è cambiato: vedi la voce M4e). Se non entrano nemmeno testo attuale, beat e regole di stile, la generazione si ferma prima di chiamare il modello (`context_overflow`). Se la finestra non è impostata si assumono 8192 token.
- L'accettazione del testo generato (`AcceptMerge`) è protetta: se la bozza è cambiata dopo la versione salvata, l'operazione è rifiutata (`stale_base`) e il testo dell'autore non viene sovrascritto.
- Un solo lavoro alla volta per scena; l'eliminazione di una scena o di un ramo annulla i lavori in corso, e così la chiusura del progetto.
- Il consumo di token (stimato o riportato dal provider) e il tempo al primo token di ogni generazione sono registrati nel progetto.
- **M2, provider e connessione ai modelli.** Le voci seguenti riguardano i provider e i ruoli.
- Si possono registrare più provider OpenAI-compatible (Ollama, LM Studio, llama.cpp, vLLM, OpenRouter e simili), modificarli ed eliminarli. L'elenco dei provider e l'assegnazione dei modelli ai ruoli Writer, Reviewer e Summarizer sono salvati nella cartella di configurazione dell'app, non nel file `.soniae`: il progetto resta condivisibile senza endpoint privati.
- Le chiavi API stanno solo nel portachiavi del sistema operativo. Non finiscono mai nel progetto, nei log o nei messaggi d'errore. Se il portachiavi non è disponibile (per esempio su Linux senza Secret Service) la chiave non viene salvata, senza alcun ripiego su file in chiaro. I provider locali che non richiedono chiave funzionano comunque.
- Elenco dei modelli di un provider, con la finestra di contesto quando il server la comunica (verificato con Ollama).
- Prova di connessione, che misura il tempo al primo token. I guasti del provider sono descritti in modo leggibile: chiave rifiutata, troppe richieste (con il tempo di attesa, se indicato), prompt troppo lungo, provider non raggiungibile.
- Se il file di configurazione è danneggiato, l'app riparte con i valori predefiniti, conserva il file vecchio come `config.json.bad-<data>` e avvisa l'autore.
- Per ogni ruolo si può impostare lo sforzo di ragionamento del modello (`reasoningEffort`): predefinito del provider, `none`, `minimal`, `low`, `medium`, `high`. Per i modelli locali con thinking si consiglia `none`.
- Se un modello rifiuta un parametro (per esempio `max_tokens` al posto di `max_completion_tokens`, la temperatura o lo sforzo di ragionamento), Soniae ritenta da solo con il parametro corretto.
- Test di integrazione facoltativi contro un Ollama locale: `SONIAE_OLLAMA_MODEL=<modello> task test-ollama`.
- I provider Anthropic e Gemini si possono registrare, ma la connessione non era ancora disponibile (arriva con M7).
- **M0, fondamenta.** L'app desktop si avvia (Wails v3, React 19, MUI) e verifica il collegamento con il backend. Ci sono i comandi di sviluppo (`task dev`, `task ci`, `task package`), il pacchetto per macOS, Windows e Linux, e una prima misura di avvio e memoria in `docs/baseline-prestazioni.md`.
- Le decisioni architetturali sono documentate negli ADR in `docs/adr/`.
- **M1, dominio e archivio del progetto.** Un progetto è un singolo file `.soniae` (SQLite) che si crea, si apre, si chiude e si copia («Salva copia»). Dopo una chiusura normale accanto al file non restano altri file. Un progetto aperto da un'altra istanza dell'app è rifiutato con un errore chiaro, e un file creato da una versione più recente di Soniae non viene aperto.
- Albero del manoscritto in atti, capitoli e scene, con creazione, rinomina, spostamento (con controllo della gerarchia), stato della scena e cancellazione.
- Testo delle scene con salvataggio automatico in una bozza di lavoro, con rilevamento dei conflitti se la bozza è cambiata nel frattempo. «Salva versione» crea una revisione immutabile; portare una scena ad Approvata salva la versione senza duplicati. Lo storico delle revisioni si può consultare.
- Story Bible con schede di personaggi, luoghi, lore e cronologia, e collegamento delle schede alle scene.
- Ricerca full-text sui titoli e sul testo delle scene, insensibile a maiuscole e accenti.
- Metadati del progetto (titolo, genere, logline, tono, punto di vista, tempo verbale, guida di stile) e impostazioni di pipeline (soglia e cicli di Auto-Refine, criteri del Reviewer, paragrafi di contesto).
- Elenco dei progetti recenti (fino a 10) nella cartella di configurazione dell'app, con la segnalazione dei file non più esistenti.
- Finestre di dialogo native per aprire e creare un progetto.
- Contratto dei servizi per il frontend in `docs/contratto-servizi.md`. Il contratto è aggiornato a ogni milestone.

### Corretto

- Se la connessione con un provider cade a metà generazione (senza il segnale di fine), l'errore è ora esplicito («stream interrupted») e il testo già scritto resta come proposta parziale, invece di sembrare una risposta completa. Vale per i provider OpenAI-compatible, Anthropic e Gemini.
- I messaggi d'errore non mostrano più la chiave API nemmeno quando il server la restituisce in un'intestazione (`x-api-key`, `x-goog-api-key`) o in un parametro `?key=` dell'URL.
- Con i modelli locali che usano un modello di chat rigido (per esempio Mistral su llama.cpp o vLLM) la richiesta non viene più rifiutata per messaggi dello stesso ruolo di fila: Soniae li unisce.
- Un valore non valido nelle preferenze dell'interfaccia (per esempio un `config.json` modificato a mano) torna al suo predefinito senza far perdere provider e ruoli.
- I testi generati da modelli che separano i paragrafi con un solo a capo non perdono più i paragrafi nella proposta né dopo l'accettazione.
- Se salvare la bozza fallisce all'uscita, l'app non si chiude più perdendo il testo: resta aperta e lascia scegliere.
- Ricaricare la finestra, chiudere il progetto o uscire con un modulo modificato e non salvato (metadati, impostazioni, Story Bible, Provider) non scarta più le modifiche in silenzio.
- La conferma «Provider salvato» non sparisce più subito, l'elenco delle revisioni si aggiorna durante la generazione e il titolo della scena non è più troncato dai badge.
- Se l'autore salva mentre una generazione sta partendo, Soniae ricarica il contesto una volta e, se la bozza cambia ancora, ferma il lavoro con `draft_conflict` prima di chiamare il modello: il prompt e la base del diff descrivono sempre lo stesso testo.
- Il testo del manoscritto nel prompt del Writer è racchiuso in tag espliciti e il modello è istruito a trattarlo come dati, non come istruzioni.
- Eliminando un provider o cambiandone la chiave, Soniae scarta il driver in cache: la nuova chiave vale subito.
- Gli adattamenti dei parametri a un modello (per esempio `max_completion_tokens` al posto di `max_tokens`) restano memorizzati tra una richiesta e l'altra, senza ritentare ogni volta.
- Se un modello con ragionamento consuma tutti i token senza scrivere testo, l'errore è ora esplicito (`reasoning_exhausted`) e indica come rimediare, invece di una risposta vuota.
- Un errore di autenticazione con portachiavi non disponibile è segnalato come problema del portachiavi e non come chiave sbagliata.
- `task dev`, `task build` e gli altri comandi non falliscono più con «`wails3`: executable file not found in `$PATH`» quando `wails3` non è installato nella shell: `task` installa `wails3` e `golangci-lint` a versione fissa in `.tools/bin` e li usa da lì.
- Un'operazione interrotta (per esempio una richiesta annullata dall'interfaccia) non può più lasciare il progetto senza i vincoli di integrità e senza il blocco esclusivo del file: impostazioni e blocco sono riapplicati a ogni connessione al database, e le scritture già avviate si completano.
