# ADR 0014 — Estensione del ReviewReport

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-30 |
| Requisiti interessati | FR-03.3, FR-03.4, TR-04 |
| Devia dalla specifica? | No: estende FR-03.3 (schema `Context/Review-Schema.excalidraw`) |

## Contesto

FR-03.3 fissa `score`, `continuity_alerts`, `style_critiques` e `rewrite_instructions`. Il diagramma `Context/Review-Schema.excalidraw` aggiunge verdetto, punteggi parziali e riferimenti puntuali al testo e alle schede. Oggi `ReviewReport` (`internal/domain/review.go`) ha solo `score`, `summary` e le tre liste, con `message` ed `excerpt` liberi. Il Reviewer non esiste ancora (arriva in M5): `revision_reviews` e `review_report_json` non vengono mai scritti e `ReviewerReportEvent` non viene mai emesso. Il tipo si può quindi rinominare senza migrazioni.

## Decisione

`ReviewReport` ha questi campi, tutti in snake_case e tutti obbligatori nello schema JSON:

| Campo | Tipo | Note |
| --- | --- | --- |
| `score` | numero 1–10 | Equivale a `overall_score` del diagramma. Resta `score` per FR-03.3 e TR-04. Lo usa l'Auto-Refine. |
| `verdict` | `pass` \| `needs_refine` | Lo ricalcola il motore: `pass` se `score >= RefineThreshold`. Il valore del modello si scarta. |
| `executive_summary` | testo | Sostituisce l'attuale `summary`. |
| `sub_scores` | oggetto | `pacing`, `dialogue`, `consistency`, `show_dont_tell`, ciascuno da 1 a 10. |
| `continuity_alerts` | lista | Vedi sotto. |
| `style_critiques` | lista | Vedi sotto. |
| `rewrite_instructions` | lista di testi | Direttive ordinate per la riscrittura. |

`ContinuityAlert`: `severity` (`high` \| `medium`), `bible_entry_id`, `quote_excerpt`, `conflict_reason`.

`StyleCritique`: `category`, `quote_excerpt`, `suggestion`.

`category` è un superinsieme del diagramma: `repetition`, `passive`, `pacing`, `show_dont_tell`, `dialogue`. Copre così anche i temi di FR-03.3 (ritmo, show-don't-tell, ripetizioni lessicali, dialoghi).

Regole:

- Le enumerazioni `Verdict`, `AlertSeverity` e `CritiqueCategory` hanno `Valid()`, sul modello di `internal/domain/enums.go`. `ReviewReport.Validate()` restituisce `ErrInvalidInput`. `Normalize()` resta com'è.
- Lo schema JSON vincolato (`internal/engine/review_schema.json`, esposto da `ReviewSchema() llm.JSONSchema`) ha `additionalProperties:false`. Un test verifica per riflessione che le sue chiavi coincidano con i tag JSON delle struct.
- I `sub_scores` sono fissi. I `ReviewCriteria` pesati di `project_settings` restano la rubrica testuale del prompt del Reviewer, non diventano punteggi.
- Un `bible_entry_id` che non appartiene alle schede taggate nella scena diventa stringa vuota. Lo applica M5, alla ricezione del report.
- Il report si salva in `revision_reviews.report_json` (ADR 0005), senza UPDATE della revisione.

## Retry del JSON non valido

FR-03.3 prevede un solo nuovo tentativo quando il Reviewer non risponde con JSON valido. Il primo E2E di M5 ha mostrato 4 chiamate al modello per una sola risposta non valida: il driver OpenAI-compatible ritenta già una volta (`GenerateJSON` in `internal/llm/client_openai.go`) e il motore ritentava ancora sopra di lui. La regola è ora questa, per il Reviewer (`internal/engine/reviewer.go`) e per il Summarizer (`internal/engine/summarizer.go`).

| Caso | Chi ritenta | Chiamate al modello |
| --- | --- | --- |
| Il modello non restituisce JSON (`llm.ErrInvalidJSON`) | Solo il driver, una volta | Al massimo 2 |
| Il JSON è valido ma fallisce la decodifica o `Validate()` | Il motore, una volta, con il motivo nel messaggio | Al massimo 2 per ogni tentativo del motore |
| Altri errori del provider (rete, autenticazione, limiti) | Nessuno | 1 |

Dopo l'ultimo tentativo l'errore è `review_invalid_json` o `summary_invalid_json`; la revisione del Writer resta salvata. Ogni chiamata è contabilizzata nell'uso dei token.

## Alternative considerate

- Rinominare `score` in `overall_score`: rompe FR-03.3 e TR-04.
- Fidarsi del `verdict` del modello: può contraddire `score` e la soglia di progetto.
- `sub_scores` dinamici dai `ReviewCriteria`: schema non fisso, difficile da vincolare e da mostrare.
- Solo le categorie del diagramma: lascerebbe fuori `dialogue` o `repetition` di FR-03.3.

## Conseguenze

- Il contratto del Reviewer è stabile prima di M5.
- Cambiano i binding TypeScript (`task gen`) e il tipo del payload di `soniae:reviewer:report`.
- Un modello che non produce mai JSON costa al massimo 2 chiamate, non 4.
- Da confermare: `category` come superinsieme del diagramma; verdetto sempre ricalcolato dal motore; la regola del retry.
