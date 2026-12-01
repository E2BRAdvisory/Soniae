# ADR 0007 — Diff e merge a blocchi

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | FR-04.2, FR-04 (cronologia e ripristino) |
| Devia dalla specifica? | No |

## Contesto

L'autore accetta o rifiuta a blocchi il testo proposto dall'AI. L'AI non sovrascrive mai il testo umano.

## Decisione

- Diff nel frontend con `diff` (jsdiff). Blocchi = paragrafi (`diffArrays` su `splitParagraphs`), dettaglio a parola (`diffWordsWithSpace`) nei blocchi modificati: un paragrafo rimosso e uno aggiunto adiacenti si abbinano in ordine come «modificato», l'eccedenza resta «rimosso» o «aggiunto». Per gli apostrofi italiani si passa a jsdiff un `Intl.Segmenter('it', { granularity: 'word' })` (`intlSegmenter`); se `Intl.Segmenter` manca o non si può creare, il diff usa il segmentatore predefinito di jsdiff (`frontend/src/lib/diff.ts`). Entrambi i lati passano da `canonicalize()` (ADR 0003).
- La base è la snapshot presa all'avvio del job, esposta come `JobInfo.SnapshotRevisionID`. Coincide con la bozza purché l'autore non scriva durante il job: il blocco dell'editor è responsabilità del frontend (ADR 0003). Il backend non lo impone: `SaveDraft` è permesso anche mentre il job gira.
- L'accettazione produce un Markdown fuso, inviato a `StudioService.AcceptMerge(sceneID, baseRevisionID, mergedMD)`, che restituisce `AcceptMergeResult{revision, draft}` (`internal/services/studio_service.go`). Il frontend costruisce `mergedMD` con `mergeBlocks`: per ogni blocco modificato l'autore sceglie la proposta o il proprio testo (tutto è accettato finché non decide altro). «Accetta proposta» resta l'accettazione in blocco, con lo stesso percorso (`pipelineStore.accept`).
- Il backend (`Store.AcceptMerge`, `internal/store/pipeline.go`) lavora in una transazione e fa un doppio controllo. (1) `baseRevisionID` deve essere ancora la revisione attiva della scena. (2) La bozza deve essere ancora identica al contenuto della base (vuota se non c'è base). Se uno dei due fallisce risponde `stale_base` e non cambia nulla: il testo scritto dopo la snapshot non si sovrascrive mai in silenzio.
- Se i controlli passano, `mergedMD` diventa una nuova revisione `human` attiva (nessuna nuova riga se è identico alla revisione attiva), la bozza prende lo stesso testo e l'indice di ricerca si aggiorna.

- **Viste del diff** (`frontend/src/features/diff/DiffView.tsx`): fianco a fianco o in linea. Aggiunto e rimosso si distinguono per colore, sottolineatura o barratura ed etichetta nascosta per gli screen reader.
- **Proposta AI** (`ProposalDiff.tsx`): a job concluso, il diff tra la snapshot di base (`snapshotRevisionId`) e la proposta, con accetta o rifiuta per blocco e «Applica selezione». Senza la snapshot il confronto non c'è e resta l'accettazione dell'intera proposta.
- **Cronologia** (Inspector): per ogni revisione anteprima, «Confronta con l'attiva» e «Ripristina»; il pulsante «Diff v1/v2» della top bar confronta le ultime due versioni della scena. Il confronto tra revisioni è di sola lettura (nessuna decisione per blocco).
- **`RestoreRevision(sceneID, revisionID, expectedActiveID)`** (`StudioService`, `Store.RestoreRevision` in `internal/store/pipeline.go`): ripristinare non riscrive la storia, aggiunge una nuova revisione. In una sola transazione: (1) `revisionID` deve appartenere alla scena (altrimenti `invalid_input`; `not_found` se non esiste); (2) `expectedActiveID` deve essere ancora la revisione attiva, altrimenti `stale_base` e non cambia nulla; (3) se la bozza è diversa dalla revisione attiva (testo autosalvato mai salvato come versione), viene prima salvata come revisione `human` attiva, così il testo corrente resta nella cronologia; (4) il contenuto della revisione scelta diventa una nuova revisione `human` attiva (nessuna riga nuova se è identico alla attiva), la bozza prende lo stesso testo e l'indice FTS si aggiorna. A differenza di `AcceptMerge`, una bozza diversa dall'attiva non è un errore. Se sulla scena gira un job il servizio risponde `scene_busy`. Il controllo del job e il ripristino non sono un'unica sezione critica: un job che parte nel mezzo prende la snapshot del testo ripristinato e il suo `AcceptMerge` vede `stale_base`.

## Alternative considerate

- Diff nel backend Go: più round-trip per un'operazione interattiva.
- Diff a livello di carattere: troppo rumoroso per la prosa.
- Ripristino che riscrive la revisione attiva o cancella le successive: violerebbe l'immutabilità delle revisioni.
- Ripristino che rifiuta con `stale_base` una bozza non salvata: farebbe perdere all'autore la scelta di tornare indietro senza un «Salva versione» preventivo.

## Conseguenze

- Concorrenza ottimistica: con `stale_base` il frontend ricarica la scena (`GetScene`) e l'autore rivede il diff sul testo attuale.
- `AcceptMerge` (M3) e `RestoreRevision` (M6) condividono `applyHumanText`: stessa regola di concorrenza e stesso aggiornamento di bozza e FTS.
- Il diff e il ripristino sono coperti da test (`frontend/src/lib/diff.test.ts`, `frontend/src/features/diff/DiffView.test.tsx`, `internal/store/revisions_restore_test.go`, `internal/services/studio_restore_test.go`); l'E2E con l'app reale è da eseguire (vedi [verifica dell'MVP](../verifica-mvp.md#m6m8-da-verificare)).
- La proposta AI passa da `splitSingleNewlines` (`lib/paragraphs.ts`) prima del diff, come in «Accetta proposta»: i modelli che separano i paragrafi con un solo a capo darebbero altrimenti un solo blocco.
