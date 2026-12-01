# ADR 0010 — Export

| Campo | Valore |
| --- | --- |
| Stato | Proposta (implementata in M9; compatibilità con le applicazioni esterne ancora da verificare a mano) |
| Data | 2026-11-28 (aggiornata il 2026-12-01) |
| Requisiti interessati | FR-04.3 |
| Devia dalla specifica? | No |

## Contesto

L'export deve essere pure-Go, con poche dipendenze e senza CGO. Il progetto non ha campi per autore e sottotitolo, e l'editor produce solo prosa (ADR 0003).

## Decisione

Il pacchetto è `internal/export`; l'unica dipendenza nuova è `github.com/yuin/goldmark` v1.7.17. Il servizio è `ProjectService.ExportManuscript` (contratto in [`docs/contratto-servizi.md`](../contratto-servizi.md#export-adr-0010)).

- **Parsing e writer.** `goldmark` (AST) alimenta un piccolo modello di blocchi condiviso da DOCX ed EPUB (paragrafi, titoli, citazioni, elenchi, linea di separazione). I writer sono propri.
- **Formati.** Markdown concatenato (il testo delle scene è copiato, con i titoli interni abbassati: vedi sotto), DOCX in OOXML minimale e EPUB 3 (nav, OPF, un XHTML per parte e per capitolo, CSS), entrambi con `archive/zip`.
- **Testo dalla bozza.** Ogni scena è esportata dalla bozza di lavoro (`scene_drafts.content_md`), cioè da ciò che l'editor mostra, non dalla revisione attiva. Il frontend completa l'autosave prima dell'export; se non riesce, non esporta. Le scene senza testo e i capitoli vuoti sono saltati; senza scene l'errore è `nothing_to_export`.
- **Filtro e titoli.** Filtro per stato della scena (vuoto = tutte). Titoli di scena e di atto opzionali: gli atti diventano parti. Senza titolo di scena, le scene sono separate da `* * *`. Un capitolo senza titolo si chiama «Capitolo N», un atto «Parte N».
- **Autore e sottotitolo.** `Author` e `Subtitle` sono opzionali in `ExportInput`, perché il progetto non ha questi campi. L'interfaccia li ricorda finché il progetto resta aperto, ma non li salva nel file.
- **Lingua fissa.** La lingua dei documenti è `it` (`dc:language`, `lang`). Non è configurabile.
- **Frontespizio e indice.** Titolo del progetto, sottotitolo e autore se presenti, data di compilazione. L'indice in Markdown è un elenco; nell'EPUB è il documento di navigazione; nel DOCX è un elenco di collegamenti interni a segnalibri (`_Toc…`) **senza numeri di pagina**, così non serve aggiornare nessun campo all'apertura.
- **EPUB.** `mimetype` è la prima voce dell'archivio, non compressa (STORED), senza extra field né data descriptor, con `version needed` 20. L'identificatore è un `urn:uuid` stabile derivato dall'ID del progetto.
- **Degradazione.** Quello che il modello di blocchi non conosce diventa testo semplice: i blocchi di codice e l'HTML in paragrafi con le righe separate da a capo (il codice in carattere a spaziatura fissa), i collegamenti e le immagini nel solo testo (o testo alternativo), le tabelle in paragrafi. I caratteri che XML non può contenere sono rimossi.
- **Scrittura atomica.** Il file temporaneo `.soniae-export-*.tmp` è creato nella cartella di destinazione, scritto, sincronizzato e rinominato sul file finale. Se qualcosa fallisce il temporaneo è rimosso e un file già esistente resta intatto. Errore: `io_error`.
- **Nessuna sovrascrittura senza conferma.** `ExportInput.overwrite` vale `false` di default: se la destinazione esiste, l'errore è `file_exists` e il file resta intatto. L'interfaccia mostra la conferma «Il file … esiste già. Sostituirlo?» e, se l'autore accetta, ripete la chiamata con `overwrite: true`. Il file sostituito mantiene i permessi che aveva; un file nuovo è creato con `0644`.
- **Titoli interni alle scene.** Un titolo scritto dentro il testo di una scena è abbassato anche nel Markdown, con lo stesso offset di DOCX ed EPUB, fino a un massimo di H6. I titoli setext diventano ATX. I blocchi di codice non sono toccati, e un fence di codice rimasto aperto è chiuso a fine scena.
- **Elenchi DOCX.** Il marcatore dell'elenco (`•` o `N.`) è preservato anche quando la voce contiene più paragrafi.
- **Estensione sempre forzata.** Il servizio aggiunge l'estensione del formato se il percorso non la ha già (confronto senza maiuscole). Il file `.soniae` aperto non può quindi essere sovrascritto. Il percorso deve essere assoluto, in una cartella esistente, e non essere una cartella.
- **Dialog.** `ChooseExportPath` apre il dialog nativo di salvataggio con un filtro solo sul formato scelto. L'interfaccia mantiene anche un campo di testo per il percorso, perché in modalità server il dialog non esiste.

## Alternative considerate

- Pandoc esterno: dipendenza non distribuibile nel binario unico.
- Librerie DOCX di terzi: più dipendenze e funzioni non necessarie.
- Indice DOCX con campo `TOC` e numeri di pagina: richiede che Word aggiorni il campo e non è calcolabile senza un motore di impaginazione.
- Esportare la revisione attiva: può differire da ciò che l'autore vede e ha scritto nell'editor.
- Salvare autore e sottotitolo nel progetto: richiede una migrazione dello schema (TR-03), fuori dallo scopo dell'export.

## Conseguenze

- Il formato è limitato alle funzioni per la prosa, coerenti con l'editor (ADR 0003): niente note, immagini incorporate, tabelle, stili personalizzati.
- Lo stato attuale dell'export è provato con test automatici (`internal/export`, servizio, dialog) e con la validità strutturale degli archivi. **Non è ancora verificato a mano**: apertura in Word, Pages, Apple Books o altro e-reader, controllo con `epubcheck`. L'elenco è in [`docs/verifica-mvp.md`](../verifica-mvp.md#m9-da-verificare).
- Un'esportazione include il testo corrente anche delle scene non approvate: va scelto con il filtro per stato.
- Un futuro campo autore nel progetto renderebbe superflui `Author` e `Subtitle` nell'input.
