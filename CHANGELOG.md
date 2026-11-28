# Changelog

Tutte le modifiche rilevanti di Soniae sono registrate qui. Il formato segue [Keep a Changelog](https://keepachangelog.com/it/1.1.0/) e il progetto adotta il [versionamento semantico](https://semver.org/lang/it/).

## [Non rilasciato]

### Aggiunto

- **M3, pipeline Writer (solo backend).** Il Writer genera una scena in streaming con un modello locale o OpenAI-compatible. L'interfaccia non c'è ancora: arriva con le prossime milestone. Le voci seguenti riguardano la generazione.
- Si può avviare la generazione di una scena (modalità Writer), seguirla in streaming, annullarla e consultare i lavori in corso e quelli appena conclusi. Le modalità con Reviewer e Auto-Refine non sono ancora disponibili e rispondono con un errore chiaro.
- Prima di generare, Soniae salva una versione del testo dell'autore. Il testo generato diventa una nuova revisione, non attiva: non sostituisce mai la bozza. Se il modello si ferma per il limite di token, la revisione è segnalata come troncata.
- Il contesto del prompt si adatta alla finestra del modello: Soniae usa solo le schede della Story Bible collegate alla scena, i riassunti dei capitoli precedenti e gli ultimi paragrafi della scena precedente. Se non entra tutto, taglia nell'ordine paragrafi più vecchi, riassunti, schede (cronologia, lore, luoghi, personaggi) e infine l'ultimo paragrafo. Se non entrano nemmeno testo attuale, beat e regole di stile, la generazione si ferma prima di chiamare il modello (`context_overflow`). Se la finestra non è impostata si assumono 8192 token.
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
- I provider Anthropic e Gemini si possono registrare, ma la connessione non è ancora disponibile: arriva con una milestone successiva.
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

- Se l'autore salva mentre una generazione sta partendo, Soniae ricarica il contesto una volta e, se la bozza cambia ancora, ferma il lavoro con `draft_conflict` prima di chiamare il modello: il prompt e la base del diff descrivono sempre lo stesso testo.
- Il testo del manoscritto nel prompt del Writer è racchiuso in tag espliciti e il modello è istruito a trattarlo come dati, non come istruzioni.
- Eliminando un provider o cambiandone la chiave, Soniae scarta il driver in cache: la nuova chiave vale subito.
- Gli adattamenti dei parametri a un modello (per esempio `max_completion_tokens` al posto di `max_tokens`) restano memorizzati tra una richiesta e l'altra, senza ritentare ogni volta.
- Se un modello con ragionamento consuma tutti i token senza scrivere testo, l'errore è ora esplicito (`reasoning_exhausted`) e indica come rimediare, invece di una risposta vuota.
- Un errore di autenticazione con portachiavi non disponibile è segnalato come problema del portachiavi e non come chiave sbagliata.
- `task dev`, `task build` e gli altri comandi non falliscono più con «`wails3`: executable file not found in `$PATH`» quando `wails3` non è installato nella shell: `task` installa `wails3` e `golangci-lint` a versione fissa in `.tools/bin` e li usa da lì.
- Un'operazione interrotta (per esempio una richiesta annullata dall'interfaccia) non può più lasciare il progetto senza i vincoli di integrità e senza il blocco esclusivo del file: impostazioni e blocco sono riapplicati a ogni connessione al database, e le scritture già avviate si completano.
