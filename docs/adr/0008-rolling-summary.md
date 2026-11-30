# ADR 0008 — Rolling summary

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | FR-02.3, FR-03.1 |
| Devia dalla specifica? | No: precisa FR-02.3 e FR-03.1 |

## Contesto

Il context packer deve riassumere i capitoli precedenti entro il budget di token.

## Decisione

- Il Summarizer parte quando una scena diventa Approvata con `StudioService.ApproveScene` (ADR 0016) e scrive `summary` della scena. Approvare con `UpdateNode` (`status` `approved`) non lo avvia.
- Il riassunto del capitolo si rigenera dai riassunti delle sole scene `approved` del capitolo (`Store.ChapterSceneSummaries`). Con una sola scena il riassunto del capitolo è quello della scena, senza una seconda chiamata al modello; senza scene riassunte il capitolo non cambia.
- Il packer usa i riassunti dei capitoli precedenti più quelli delle sole scene `approved` che precedono la scena nel suo capitolo (`SceneContext.SceneSummaries`). Se il prompt è troppo grande, taglia prima i riassunti dei capitoli (dal più remoto), poi quelli delle scene (dalla più remota), poi la coda della scena precedente (ADR 0009).
- Quando una scena esce da `approved` (qualunque transizione, anche automatica: per esempio una nuova generazione la riporta a `needs_revision`), lo store azzera `summary` della scena e del suo capitolo nella stessa transazione (`invalidateSummaries`). Il riassunto del capitolo si rifà alla prossima approvazione di una sua scena.
- Il riassunto della scena si scrive solo se la scena è ancora `approved` al termine della chiamata (`SaveSceneSummary`): se l'autore l'ha riaperta nel frattempo, il risultato è scartato.
- Il Summarizer risponde con JSON vincolato a `internal/engine/summary_schema.json` (`summary`, `facts[]`), con un solo tentativo in più se la risposta non è valida (poi `summary_invalid_json`). Il prompt non si taglia: se non entra nella finestra del modello, errore `context_overflow`.

## Alternative considerate

- Riassumere a ogni salvataggio: costoso e instabile.
- Un solo riassunto cumulativo: si degrada a ogni passaggio.

## Conseguenze

- Una scena non approvata non entra nel riassunto.
- Se la scena torna modificabile, i riassunti della scena e del capitolo sono azzerati e si rigenerano alla nuova approvazione. Nel frattempo il capitolo non ha riassunto, anche se altre sue scene sono approvate.
- Un capitolo con molte scene richiede una chiamata al Summarizer in più a ogni approvazione.
- Implementato in M5 (`internal/engine/summarizer.go`, `internal/store/review.go`, `internal/store/tree.go`).
