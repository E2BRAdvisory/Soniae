# ADR 0005 — Integrazioni allo schema TR-03

| Campo | Valore |
| --- | --- |
| Stato | Proposta (il solo tokenizer FTS5 è verificato dallo spike) |
| Data | 2026-11-28 |
| Requisiti interessati | TR-03, TR-05, FR-01.2, FR-01.3, FR-04.1 |
| Devia dalla specifica? | Sì: estende TR-03 |

## Contesto

TR-03 non copre impostazioni di progetto, report di review, consumo di token (TR-05), tono (FR-01.2) e migrazioni.

## Decisione

- `project_settings`: soglia e massimo di cicli di Auto-Refine, criteri pesati, N paragrafi, stile.
- `revision_reviews(id, revision_id, job_id, score, report_json, created_at)`: sostituisce l'UPDATE di `review_report_json` su una revisione immutabile.
- `llm_usage`: job, ruolo, modello, token in/out/cached, TTFT.
- `project_meta.tone`.
- CHECK su `status`: `draft`, `in_review`, `needs_revision`, `approved`, mappati su Bozza, In Revisione, Da Rivedere, Approvata.
- Relazioni tra personaggi in `details_json`, con schema.
- FTS5 con `tokenize='unicode61 remove_diacritics 2'`.
- ID UUIDv7; `sort_order` a intervalli (passo 1024); tabella `schema_migrations`.

## Alternative considerate

- Report dentro la revisione: richiederebbe un UPDATE.
- ID autoincrementali: poco adatti a file condivisi e uniti via git.

## Conseguenze

- Tutte queste tabelle entrano nella migrazione 0001 (M1) e nessuna esiste ancora, tranne la prova di FTS5.
- `manuscript_fts` resta autonoma e va aggiornata dallo store nella stessa transazione.

## Verifica (spike M0)

`TestSpikeFTS5` in `internal/store/spike_test.go`: una tabella fts5 autonoma (`scene_id UNINDEXED`, `title`, `content_md`) con `tokenize='unicode61 remove_diacritics 2'` funziona in `modernc.org/sqlite` v1.63.0:

- «perche» trova «Perché», «citta» trova «città»;
- prefisso `ritard*` e frase `"tre ore"`;
- `snippet()` con evidenziazione;
- sincronizzazione manuale con `DELETE` e reinserimento.

Il resto delle integrazioni non è stato provato.
