# Guida utente

Soniae è uno studio editoriale per scrivere opere narrative lunghe con l'aiuto di modelli linguistici (LLM). Tu scrivi e decidi; i modelli propongono. Nessun testo dell'AI sostituisce il tuo senza che tu lo accetti.

La versione descritta è la 1.0. Alcune parti non sono ancora state provate su tutti i sistemi: sono indicate nel testo e in [Verifica dell'MVP](verifica-mvp.md).

## Indice

- [Installazione](#installazione)
- [Il primo progetto](#il-primo-progetto)
- [Story Bible](#story-bible)
- [Configurare i provider](#configurare-i-provider)
- [Ruoli e ragionamento](#ruoli-e-ragionamento)
- [Generare, rivedere, Auto-Refine](#generare-rivedere-auto-refine)
- [Diff e merge](#diff-e-merge)
- [Cronologia e ripristino](#cronologia-e-ripristino)
- [Approvazione e rolling summary](#approvazione-e-rolling-summary)
- [Ricerca](#ricerca)
- [Focus, scorciatoie e preferenze](#focus-scorciatoie-e-preferenze)
- [Export](#export)
- [Dove stanno i file](#dove-stanno-i-file)
- [Privacy](#privacy)

## Installazione

Soniae è un'app unica per macOS (Apple Silicon), Windows (x64) e Linux. Non serve installare altro per usarla, salvo un modello: locale (per esempio [Ollama](https://ollama.com)) o cloud con una tua chiave API.

### macOS

Apri lo zip del pacchetto e trascina `soniae.app` in Applicazioni. L'app ha solo una firma «ad hoc»: non è firmata con un Developer ID né notarizzata da Apple. Al primo avvio macOS (Gatekeeper) può quindi rifiutarsi di aprirla.

- Tieni premuto Ctrl, fai clic sull'app, scegli **Apri** e conferma.
- In alternativa, in Impostazioni di Sistema, Privacy e sicurezza, premi **Apri comunque** dopo il primo tentativo.
- Da Terminale: `xattr -dr com.apple.quarantine /Applications/soniae.app`.

### Windows

Esegui l'installer NSIS (`soniae-amd64-installer.exe`). Installa anche il runtime WebView2 se manca. L'installer non è firmato: Windows può mostrare un avviso di SmartScreen. Questo percorso non è ancora stato provato su una macchina Windows reale.

### Linux

Ci sono un AppImage e un pacchetto `.deb`. Servono GTK 4 e WebKitGTK 6.0, che sono nelle versioni recenti delle distribuzioni (Ubuntu 24.04, Debian 13).

- `.deb`: installalo con il gestore di pacchetti; dichiara da sé le dipendenze `libgtk-4-1` e `libwebkitgtk-6.0-4`.
- AppImage: rendilo eseguibile (`chmod +x`) e avvialo. Il sistema deve avere GTK 4 e WebKitGTK 6.0.

Per salvare le chiavi API serve anche un Secret Service (gnome-keyring o KWallet): vedi [Configurare i provider](#configurare-i-provider). Anche i pacchetti Linux non sono ancora stati provati su una macchina reale.

## Il primo progetto

Un progetto è **un solo file** `.soniae`: puoi copiarlo, metterlo sotto git o condividerlo. Non contiene le chiavi API.

1. Nella schermata iniziale scegli **Nuovo progetto** (o dal menu File, «Nuovo progetto…»). Scegli dove salvare il file, poi dai il **Titolo del progetto** e premi **Crea**. **Apri progetto** apre un file esistente; sotto, **Progetti recenti** elenca gli ultimi aperti (**Rimuovi** toglie una voce).
2. Nel **Navigator** a sinistra crea la struttura: **Nuovo atto**, poi capitoli e scene (menu della voce: **Nuovo capitolo**, **Nuova scena**, **Rinomina**, **Sposta su**, **Sposta giù**, **Sposta in**, **Elimina…**). L'icona dice lo stato della scena: ○ bozza, ◐ in revisione o da rivedere, ● approvata.
3. Apri una scena e scrivi nell'editor. Il testo si salva da solo dopo 3 secondi di inattività; la barra di stato mostra «Salvato Xs fa».
4. **Salva versione** (o Cmd/Ctrl+S) congela il testo come versione nella cronologia.
5. Il **beat** è ciò che deve accadere nella scena. Lo scrivi nell'Inspector, a destra, ed è la base della generazione. Compare sopra l'editor nella barra «BEAT SCENA».
6. Le viste in alto sono **Manoscritto**, **Story Bible** e **Progetto**. In **Progetto** stanno titolo, genere, logline, tono di voce, punto di vista, tempo verbale, guida di stile (le regole che il Writer segue in ogni scena) e le **Impostazioni pipeline**: paragrafi di contesto, soglia di Auto-Refine, cicli massimi e criteri del Revisore.

Prima di chiudere l'app Soniae salva la bozza. Se non ci riesce, chiede «Esci comunque» o «Annulla».

## Story Bible

La Story Bible è la memoria dell'opera: schede di **Personaggi**, **Luoghi**, **Lore e regole del mondo** e **Cronologia**. Si trova nella vista Story Bible e, con i conteggi, nel Navigator.

- **Nuovo** crea una scheda; compili nome, sintesi e i campi della categoria. **Elimina** rimuove la scheda e i suoi collegamenti.
- Collega le schede a una scena dall'Inspector (**Aggiungi scheda**, sezione «Schede della Story Bible»). Il Writer vede **solo** le schede collegate alla scena: se non ne colleghi, non ne vede nessuna.
- Il Revisore usa le stesse schede per segnalare le incoerenze («Avvisi di continuità»).

## Configurare i provider

I modelli si configurano nella **Model Matrix**, una finestra separata: menu Finestra, «Model Matrix», o Cmd/Ctrl+Maiusc+M. Le modifiche valgono subito nella finestra principale.

Nel pannello **Provider** premi **Nuovo provider**, scegli un **preset** (si compila da solo l'URL) o scrivi **Nome**, **Tipo** e **URL base**, poi **Salva provider**. Con **Scopri modelli** vedi i modelli disponibili; **Prova connessione** misura il tempo al primo token; **Verifica tutti** controlla lo stato di ogni provider senza consumare token.

### Locali

Non hanno bisogno di chiave. Il tipo è «OpenAI-compatible».

- **Ollama**: preset `http://localhost:11434/v1`. Avvia Ollama e scarica un modello.
- **LM Studio**: preset `http://localhost:1234/v1`. Avvia il server locale dal programma.
- **llama.cpp** (e vLLM, o altri server compatibili): non ha un preset. Crea un provider di tipo «OpenAI-compatible» con l'URL `/v1` del tuo server.

### Cloud

- **OpenAI-compatible** (preset **OpenAI** e **OpenRouter**): inserisci la chiave del servizio.
- **Anthropic** (preset, tipo «Anthropic»).
- **Google Gemini** (preset, tipo «Gemini»).

Le chiavi di Anthropic e Gemini sono state provate solo contro server simulati, non con chiavi reali.

### Dove va la chiave API

Dopo aver salvato un provider che richiede una chiave, usa il campo **Chiave API** e **Salva chiave**. La chiave va **solo nel portachiavi del sistema operativo** (Keychain su macOS, Gestione credenziali su Windows, Secret Service su Linux), con servizio `soniae`. Non è mai nel file `.soniae`, né in `config.json`, né nei log. Una volta salvata non viene più mostrata; **Rimuovi chiave** la cancella.

Su Linux senza un Secret Service (gnome-keyring, KWallet) la chiave **non si salva**, e Soniae non ricade mai su un file in chiaro: i provider locali funzionano comunque, quelli cloud no finché non attivi un portachiavi.

## Ruoli e ragionamento

Soniae distingue tre ruoli, e ognuno usa il proprio provider e modello:

- **Writer**: scrive la bozza della scena.
- **Reviewer** (il «Revisore»): giudica il testo.
- **Summarizer** (il «Riassuntore»): riassume le scene approvate.

Nel pannello **Matrice dei ruoli** scegli per ciascuno **Provider** e **Modello**, e se vuoi **Temperature**, **Top-p**, **Token massimi di output**, **Finestra di contesto** (0 = 8192), **Budget di ragionamento**, **Sforzo di ragionamento** e un **System prompt personalizzato**. Poi **Salva matrice**.

Lo **Sforzo di ragionamento** (`Predefinito del provider`, `none`, `minimal`, `low`, `medium`, `high`) regola quanto il modello «pensa» prima di rispondere. Per i modelli locali con thinking imposta `none`: altrimenti il ragionamento può consumare tutti i token e la generazione fallisce. Per Anthropic e Gemini il ragionamento vale anche come budget di token.

I modelli piccoli (per esempio da 2 miliardi di parametri) funzionano, ma il giudizio del Revisore è meno affidabile: produce più falsi avvisi.

La Model Matrix mostra anche il **consumo di token** per ruolo, provider e modello e permette di **provare il prompt di critica** su un brano senza aprire un progetto.

## Generare, rivedere, Auto-Refine

Con una scena aperta e il beat scritto:

- **Genera** (Cmd/Ctrl+Invio) avvia il Writer. Il testo arriva in streaming nella vista **Proposta AI** e la tua bozza resta in sola lettura. **Stop** interrompe; **Rigenera** ripete. Se interrompi, il testo già scritto diventa una proposta parziale che puoi accettare o scartare.
- **Write + Review** fa seguire al Writer il giudizio del Revisore. Richiede il ruolo Reviewer assegnato nella Model Matrix.
- Con l'opzione **Auto-Refine**, se il voto è sotto la soglia delle impostazioni del progetto il Writer riscrive il testo seguendo le istruzioni del Revisore e il Revisore lo rigiudica, fino al numero massimo di cicli (al massimo 3). Ogni riscrittura è una nuova versione: la proposta finale è l'ultima iterazione, non necessariamente la migliore.

Il rapporto del Revisore compare nell'Inspector (pannello **Revisore**): punteggio da 1 a 10, verdetto («Superata» o «Da migliorare»), **Voti per criterio**, **Avvisi di continuità**, **Critiche di stile** con citazione del passo, **Istruzioni di riscrittura**. **Evidenzia nel testo** segna i passi citati.

Se qualcosa va storto (modello non configurato, chiave rifiutata, finestra di contesto troppo piccola, risposta non valida del Revisore) compare un messaggio con il rimedio, e la proposta del Writer resta comunque salvata.

## Diff e merge

Con la proposta aperta, la scheda **Diff** la confronta con il tuo testo a blocchi (i paragrafi). Cambia la modalità tra **Affiancata** e **In linea**. Per ogni blocco scegli **Accetta** o **Rifiuta** (**Accetta tutto** e **Rifiuta tutto** per tutti), poi **Applica selezione**: nasce una nuova versione con i blocchi accettati; quelli rifiutati restano come li avevi scritti. **Accetta proposta** prende invece tutto il testo dell'AI.

Il tuo testo non viene mai sovrascritto in silenzio. Se la scena è cambiata mentre la proposta era aperta, Soniae lo dice e non applica niente.

**Diff v1/v2**, nella barra in alto, confronta le ultime due versioni della scena.

## Cronologia e ripristino

L'Inspector elenca le **Revisioni della scena**, con autore (tu o l'AI), modello e punteggio del Revisore. Da lì puoi vedere l'anteprima, **Confronta con l'attiva** e **Ripristina**.

Ripristinare non cancella niente: il testo della versione vecchia diventa una nuova versione attiva. Se nella bozza c'è testo salvato in automatico ma mai salvato come versione, viene prima salvato come versione, così non si perde. Il ripristino non è disponibile durante una generazione o con una proposta aperta.

Se la bozza risulta modificata altrove (per esempio da un'altra finestra), Soniae mostra «La bozza è stata modificata altrove» e ti lascia scegliere tra **Usa la versione salvata** e **Mantieni il mio testo**.

## Approvazione e rolling summary

Quando una scena è a posto, premi **Approva & Aggiorna Rolling Summary** nell'Inspector (o porta lo stato a «Approvata», che chiede conferma). Soniae salva una versione del testo e il Summarizer, in background, riassume la scena e rigenera il riassunto del capitolo.

Il Writer riceve i riassunti dei capitoli precedenti e quelli delle scene già approvate del capitolo corrente, così mantiene la continuità senza leggere tutto il libro. Le scene non approvate non entrano nel riassunto.

- Se riporti la scena a «Bozza» o «Da Rivedere» il suo riassunto e quello del capitolo si azzerano e si rifanno alla prossima approvazione.
- Se il Summarizer fallisce, la scena resta approvata ma senza riassunto.
- I fatti che il Summarizer estrae sono solo informativi: non sono salvati e non modificano la Story Bible.
- Si può approvare anche un testo troncato: controlla prima l'avviso del modello.

## Ricerca

Cmd/Ctrl+Maiusc+F (o la lente in alto) apre «Cerca nel manoscritto»: cerca parole nei titoli e nel testo delle scene, senza distinguere maiuscole e accenti. Il risultato mostra l'estratto e porta alla scena.

## Focus, scorciatoie e preferenze

- **Focus** (pulsante, menu Vista o Cmd/Ctrl+Maiusc+Invio): resta solo il testo della scena e i paragrafi diversi da quello in cui scrivi sono attenuati. Si esce con Esc o con «Esci da Focus». Serve una scena aperta.
- **Scorciatoie** (Cmd/Ctrl+/ o il pulsante in alto): l'elenco completo, con formattazione e tasti del Navigator. Le principali: Cmd/Ctrl+Maiusc+F cerca, Cmd/Ctrl+Maiusc+E esporta, Cmd/Ctrl+Maiusc+1 e +2 mostrano o nascondono Navigator e Inspector, Cmd/Ctrl+Invio genera.
- **Preferenze**: tema («Come il sistema», «Chiaro», «Scuro»), dimensione del testo (14–24 px), larghezza della colonna (600–1000 px) e «Macchina da scrivere» (la riga del cursore resta a metà altezza).
- L'interfaccia rispetta la richiesta del sistema di ridurre il movimento. Il primo elemento raggiungibile con Tab è il link «Vai all'editor».

## Export

**Export** nella barra in alto (o Cmd/Ctrl+Maiusc+E) apre «Esporta manoscritto». Scegli:

- **Formato**: Markdown (.md), Word (.docx) o EPUB 3 (.epub).
- **Scene da includere, per stato**: Bozza, In revisione, Da rivedere, Approvata. Tutte sono selezionate all'inizio.
- **Titoli**: delle scene e degli atti (gli atti diventano parti).
- **Autore** e **Sottotitolo**, facoltativi. Il progetto non li conserva: li ricordi finché resta aperto.
- **File di destinazione**: **Scegli…** apre il dialog di salvataggio; l'estensione del formato è sempre aggiunta se manca. Se il file esiste già, Soniae chiede «Il file … esiste già. Sostituirlo?»: con «Sostituisci» lo rimpiazza (mantenendo i permessi), con «Annulla» non lo tocca.

Il documento ha frontespizio, indice, parti, capitoli e scene; la lingua è l'italiano. Il testo di ogni scena è quello dell'**editor** (la bozza), non l'ultima versione approvata. Le scene senza testo sono saltate; senza scene da esportare compare un errore. La scrittura è sicura: se fallisce, un file già esistente non viene toccato.

Sono supportati titoli, paragrafi, corsivo, grassetto, citazioni, elenchi e separatori. Il resto (tabelle, immagini, codice, HTML) diventa testo semplice.

L'apertura dei file in Word, Pages e Apple Books e il controllo con `epubcheck` **non sono ancora stati verificati a mano** ([verifica](verifica-mvp.md#m9-da-verificare)).

## Dove stanno i file

- **Il progetto**: il file `.soniae` che hai scelto. Mentre è aperto, accanto compaiono dei file di servizio di SQLite (per esempio `-wal`); dopo una chiusura normale spariscono. Per copiare il progetto chiudilo prima. Un progetto aperto da un'altra istanza dell'app viene rifiutato.
- **La configurazione dell'app**: la cartella `Soniae` dentro la cartella di configurazione dell'utente del sistema (su macOS `~/Library/Application Support/Soniae`). Contiene `config.json` (provider, matrice dei ruoli, preferenze dell'interfaccia) e `recent.json` (progetti recenti). Se `config.json` è danneggiato, l'app riparte con i valori predefiniti, conserva il file vecchio come `config.json.bad-<data>` e ti avvisa.
- **Le chiavi API**: nel portachiavi del sistema, non in questi file.

## Privacy

Soniae è **local-first**: non ha un server, non ha account e non invia telemetria. L'unico traffico di rete parte dall'app verso gli endpoint dei provider che configuri tu. Con un modello locale, nessun testo lascia il computer. Con un provider cloud, il testo della scena, le schede collegate e i riassunti vengono inviati a quel provider, con le sue regole sui dati.
