# ADR 0004 — Working copy della scena (`scene_drafts`)

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | FR-01.3, FR-04.2, TR-03, NFR (resilienza: autosave 3 s) |
| Devia dalla specifica? | Sì: aggiunge una tabella a TR-03 |

## Contesto

L'autosave scatta dopo 3 s di inattività. Se ogni salvataggio creasse una revisione, nascerebbero migliaia di righe in `scene_revisions`. Aggiornare una revisione violerebbe l'invariante di immutabilità.

## Decisione

- Nuova tabella `scene_drafts(scene_id PK, content_md, base_revision_id, draft_version, updated_at)`. `draft_version` serve alla concorrenza ottimistica.
- L'autosave scrive solo in `scene_drafts`.
- Le revisioni immutabili nascono da: snapshot `human` prima di ogni generazione AI, «Salva versione», accettazione di un merge, cambio di stato in Approvata.

## Alternative considerate

- Una revisione per autosave: troppe righe.
- UPDATE sull'ultima revisione: viola l'invariante human-in-the-loop.

## Conseguenze

- La migrazione 0001 deve includere la tabella (M1).
- L'FTS indicizza la bozza, non solo le revisioni (vedi ADR 0005).
- Proposta non ancora implementata: lo schema non esiste in M0.
