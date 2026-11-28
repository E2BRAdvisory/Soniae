# ADR 0007 — Diff e merge a blocchi

| Campo | Valore |
| --- | --- |
| Stato | Accettata per la parte backend (`AcceptMerge`); il diff nel frontend (jsdiff) resta _proposto_ fino a M6 |
| Data | 2026-11-28 |
| Requisiti interessati | FR-04.2 |
| Devia dalla specifica? | No |

## Contesto

L'autore accetta o rifiuta a blocchi il testo proposto dall'AI. L'AI non sovrascrive mai il testo umano.

## Decisione

- Diff nel frontend con `diff` (jsdiff) e opzione `intlSegmenter` per gli apostrofi. Blocchi = paragrafi, dettaglio a parola. Entrambi i lati passano da `canonicalize()` (ADR 0003).
- La base è la snapshot presa all'avvio del job, esposta come `JobInfo.SnapshotRevisionID`. Coincide con la bozza purché l'autore non scriva durante il job: il blocco dell'editor è responsabilità del frontend (ADR 0003). Il backend non lo impone: `SaveDraft` è permesso anche mentre il job gira.
- L'accettazione produce un Markdown fuso, inviato a `StudioService.AcceptMerge(sceneID, baseRevisionID, mergedMD)`, che restituisce `AcceptMergeResult{revision, draft}` (`internal/services/studio_service.go`). In M4c l'accettazione è in blocco: il frontend passa il testo AI come `mergedMD`. Il diff a blocchi con jsdiff arriva in M6.
- Il backend (`Store.AcceptMerge`, `internal/store/pipeline.go`) lavora in una transazione e fa un doppio controllo. (1) `baseRevisionID` deve essere ancora la revisione attiva della scena. (2) La bozza deve essere ancora identica al contenuto della base (vuota se non c'è base). Se uno dei due fallisce risponde `stale_base` e non cambia nulla: il testo scritto dopo la snapshot non si sovrascrive mai in silenzio.
- Se i controlli passano, `mergedMD` diventa una nuova revisione `human` attiva (nessuna nuova riga se è identico alla revisione attiva), la bozza prende lo stesso testo e l'indice di ricerca si aggiorna.

## Alternative considerate

- Diff nel backend Go: più round-trip per un'operazione interattiva.
- Diff a livello di carattere: troppo rumoroso per la prosa.

## Conseguenze

- Concorrenza ottimistica: con `stale_base` il frontend ricarica la scena (`GetScene`) e l'autore rivede il diff sul testo attuale.
- `AcceptMerge` è implementato e testato lato backend (M3). Restano da fare nel frontend il diff jsdiff (M6) e la verifica del supporto di `intlSegmenter`.
