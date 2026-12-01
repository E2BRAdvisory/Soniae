# ADR 0004 — Working copy della scena (`scene_drafts`)

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | FR-01.3, FR-04.2, TR-03, NFR (resilienza: autosave 3 s) |
| Devia dalla specifica? | Sì: aggiunge una tabella a TR-03 |

## Contesto

L'autosave scatta dopo 3 s di inattività. Se ogni salvataggio creasse una revisione, nascerebbero migliaia di righe in `scene_revisions`. Aggiornare una revisione violerebbe l'invariante di immutabilità.

## Decisione

- Nuova tabella `scene_drafts(scene_id PK, content_md, base_revision_id, draft_version, updated_at)`. `draft_version` serve alla concorrenza ottimistica.
- L'autosave scrive solo in `scene_drafts`.
- Le revisioni immutabili nascono da: snapshot `human` prima di ogni generazione AI, «Salva versione», accettazione di un merge, cambio di stato in Approvata.
- «Salva versione» è `ProjectService.SnapshotScene`: salva la bozza come revisione `human` attiva. Se la bozza è uguale alla revisione attiva restituisce quella, senza scrivere.
- Il passaggio di una scena ad `approved` (`UpdateNode`) crea la revisione con la stessa logica e nella stessa transazione, quindi senza duplicati se il testo non è cambiato.
- `SaveDraft` usa la concorrenza ottimistica: `UPDATE ... WHERE draft_version = ExpectedVersion` e, se non tocca righe, fallisce con `ErrDraftConflict` (codice `draft_conflict`). Ogni salvataggio incrementa `draft_version` e aggiorna l'FTS nella stessa transazione.

## Alternative considerate

- Una revisione per autosave: troppe righe.
- UPDATE sull'ultima revisione: viola l'invariante human-in-the-loop.

## Conseguenze

- La migrazione 0001 include la tabella (`internal/store/migrations/0001_init.sql`).
- L'FTS indicizza la bozza, non solo le revisioni (vedi ADR 0005).
- Implementata in M1 (`internal/store/scene.go`, `internal/store/revisions.go`, `internal/store/tree.go`).
- Lo snapshot `human` prima della generazione AI è dalla M3 e l'accettazione di un merge a blocchi dalla M6 ([ADR 0007](0007-diff-merge.md)). Anche `RestoreRevision` aggiorna la bozza, nella stessa transazione.
