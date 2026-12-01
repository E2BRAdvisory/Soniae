# ADR 0005 — Integrazioni allo schema TR-03

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | TR-03, TR-05, FR-01.2, FR-01.3, FR-04.1 |
| Devia dalla specifica? | Sì: estende TR-03 |

## Contesto

TR-03 non copre impostazioni di progetto, report di review, consumo di token (TR-05), tono (FR-01.2) e migrazioni.

## Decisione

- `project_settings`: soglia e massimo di cicli di Auto-Refine, criteri pesati, N paragrafi, stile.
- `revision_reviews(id, revision_id, job_id, score, report_json, created_at)`: sostituisce l'UPDATE di `review_report_json` su una revisione immutabile.
- `llm_usage`: job, ruolo, modello, token in/out/cached, TTFT (dalla migrazione 0002 anche provider, token scritti in cache e durata della chiamata).
- `project_meta.tone`.
- CHECK su `status`: `draft`, `in_review`, `needs_revision`, `approved`, mappati su Bozza, In Revisione, Da Rivedere, Approvata.
- Relazioni tra personaggi in `details_json`, con schema.
- FTS5 con `tokenize='unicode61 remove_diacritics 2'`.
- ID UUIDv7; `sort_order` a intervalli (passo 1024); tabella `schema_migrations`.

## Alternative considerate

- Report dentro la revisione: richiederebbe un UPDATE.
- ID autoincrementali: poco adatti a file condivisi e uniti via git.

## Conseguenze

- Tutte queste tabelle sono nella migrazione 0001 (`internal/store/migrations/0001_init.sql`), implementata in M1.
- Le API dello store per `revision_reviews` (M5) e `llm_usage` (M3, ampliata in M7) esistono; per `project_settings.role_overrides_json` no: la colonna non è usata (vedi [ADR 0006](0006-config-applicativa.md)).
- `manuscript_fts` resta autonoma e va aggiornata dallo store nella stessa transazione.

## Aggiunte rispetto al testo originale (M1)

La migrazione 0001 va oltre quanto elencato sopra:

- **CHECK** sui valori: `category` della Bible (`character`, `location`, `lore`, `timeline`), `node_type` (`act`, `chapter`, `scene`), `author_type` (`human`, `writer_ai`, `refine_ai`), `status` (solo le scene: le scene hanno uno dei quattro stati, atti e capitoli `NULL`), gerarchia (`parent_id` nullo se e solo se è un atto), `details_json` che deve essere un oggetto JSON valido, intervalli di `project_settings` (soglia 0-10, cicli 0-3), titolo del progetto non vuoto.
- **Indice unico** `project_meta_single_row` su `((1))`: `project_meta` ha una sola riga.
- **Trigger** `scene_revisions_no_update`: un UPDATE su `scene_revisions` fallisce (`scene_revisions is immutable`), a garanzia dell'invariante human-in-the-loop. La colonna `review_report_json` resta per conformità a TR-03 e non viene mai scritta.
- `llm_usage.scene_id` è `ON DELETE SET NULL`: cancellare una scena non cancella il consumo di token già registrato.
- **Timestamp UTC a larghezza fissa** (`2006-01-02T15:04:05.000000000Z`, scritti dallo store): l'ordine lessicografico del testo coincide con quello cronologico.
- `project_settings.role_overrides_json`, colonna riservata agli override per progetto di ADR 0006, per ora inutilizzata.
- `schema_migrations` e `PRAGMA user_version` restano allineati.

## Aggiornamento M7: consumo di token

La migrazione `internal/store/migrations/0002_usage.sql` amplia `llm_usage` per la Model Matrix (TR-05). Le righe già presenti prendono i valori neutri: provider sconosciuto, nessuna scrittura in cache, durata 0.

- `provider_id TEXT NOT NULL DEFAULT ''`: il provider del profilo del ruolo al momento della chiamata.
- `tokens_cache_write INTEGER NOT NULL DEFAULT 0`: parte di `tokens_in` scritta in una cache di prompt (Anthropic).
- `duration_ms INTEGER NOT NULL DEFAULT 0`: dalla richiesta alla fine dello stream o della risposta.
- Indice `llm_usage_role_created (role, created_at)` per gli aggregati.
- `tokens_in` è sempre il prompt intero; `tokens_cached` e `tokens_cache_write` ne sono parti. I driver Anthropic e Gemini riportano il consumo reale; altrimenti vale la stima del motore.
- API esistenti: `Store.RecordUsage` (rifiuta valori negativi), `Store.UsageSummary(since)` (somme per ruolo, provider e modello; le medie di TTFT e durata ignorano le chiamate senza misura) e `Store.RecentUsage(limit)` (predefinito 50, massimo 500), esposti da `StudioService.UsageSummary` e `StudioService.RecentUsage`.
- Dopo ogni chiamata il motore emette `soniae:usage` anche se il salvataggio fallisce (i token sono stati spesi): vedi [ADR 0011](0011-contratto-eventi-tipizzato.md).
- `TestCritique` della Model Matrix non scrive in `llm_usage`.

## Verifica (spike M0)

`TestSpikeFTS5` in `internal/store/spike_test.go`: una tabella fts5 autonoma (`scene_id UNINDEXED`, `title`, `content_md`) con `tokenize='unicode61 remove_diacritics 2'` funziona in `modernc.org/sqlite` v1.63.0:

- «perche» trova «Perché», «citta» trova «città»;
- prefisso `ritard*` e frase `"tre ore"`;
- `snippet()` con evidenziazione;
- sincronizzazione manuale con `DELETE` e reinserimento.

Il resto delle integrazioni non è stato provato.
