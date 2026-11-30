# ADR 0015 — Macchina a stati della scena e PARTIAL_DRAFT

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-30 |
| Requisiti interessati | FR-01.3, FR-03.2, FR-04.2, TR-03, TR-04 |
| Devia dalla specifica? | No: precisa FR-01.3 e ADR 0005 (schema `Context/State-Machine.excalidraw`) |

## Contesto

Il diagramma `Context/State-Machine.excalidraw` ha sei stati, mentre FR-01.3 e il CHECK di `scenes.status` (ADR 0005) ne hanno quattro. Oggi un job annullato scarta il testo già generato (`internal/engine/pipeline.go`, `frontend/src/stores/pipelineStore.ts`). `Context/ERD.excalidraw` e `Context/Flusso.excalidraw` vanno poi verificati contro TR-03 e TR-04.

## Decisione

Nessuna nuova colonna e nessuna migrazione.

**Stati derivati** (non persistiti):

- BEAT_READY: scena `draft` con beat e senza proposte.
- WRITING_STREAM: job in fase `writing` o `refining`.
- PARTIAL_DRAFT: job annullato con `JobInfo.Partial` vero.

**Stati persistiti** in `scenes.status`:

- IN_REVIEW → `in_review`.
- NEEDS_DECISION → `needs_revision`.
- APPROVED → `approved`, raggiungibile solo con `ApproveScene` (ADR 0016) o con la scelta manuale dell'autore.

Transizioni automatiche (implementate in M5, `Engine.transition` e `Store.TransitionScene`, che rifiuta `approved`):

- `in_review`: all'inizio della prima fase `reviewing` (iterazione 0) di un job `writer_review` o `auto_refine`.
- `needs_revision`: alla fine di ogni job che ha prodotto una revisione (`JobInfo.RevisionID` non vuoto), qualunque sia l'esito (completato, fallito o annullato). Un job Summarizer non cambia lo stato.
- Una scena che esce da `approved` perde il riassunto suo e del capitolo (ADR 0008).
- Se la scena è stata cancellata nel frattempo, la transizione si ignora; ogni altro errore si registra nel log e non fa fallire il job.

**Testo parziale.** Se il job è annullato, o lo stream fallisce, con testo accumulato non vuoto, il testo si salva come revisione `writer_ai` **non attiva** (`context.WithoutCancel`, come il salvataggio normale). Il segno «parziale» vive solo in `JobInfo`: i nuovi campi `Partial` e `RevisionID` (che esiste già per le revisioni complete). Senza testo accumulato non si salva niente. Se la scena è stata cancellata nel frattempo, `ErrNotFound` si registra nel log e si ignora. L'autore vede la proposta parziale e la accetta o scarta con lo stesso `AcceptMerge` (ADR 0007); `ListJobs` la ripristina dopo un ricaricamento.

**Coerenza di ERD e Flusso con TR-03 e TR-04:**

- StreamChat e RefineStream corrispondono a `Provider.Stream`.
- GenerateJSON corrisponde a `Provider.GenerateJSON`.
- «Vincoli StoryBible + Rubrica» è il prompt del Reviewer.
- `iter<3` corrisponde a `RefineMaxLoops` (massimo 3).

## Alternative considerate

- Colonna `is_partial` su `scene_revisions`: migrazione per un'informazione che serve solo finché la proposta è aperta.
- Scartare il testo parziale (stato attuale): l'autore perde ciò che ha già visto in streaming.
- Salvare il parziale come revisione attiva: violerebbe l'invariante human-in-the-loop.

## Conseguenze

- Un annullamento non fa più perdere testo; il costo è una revisione AI non attiva in più.
- Il segno «parziale» non sopravvive al riavvio dell'app se `JobInfo` non è più in memoria: la revisione resta comunque nella cronologia.
- Da confermare: segno parziale solo in `JobInfo`, senza colonna.
- Con `auto_refine` l'autore trova più revisioni non attive: la bozza iniziale (`writer_ai`) e una `refine_ai` per ogni giro. Ogni passaggio del Writer è una revisione nuova; nel buffer di streaming della UI ogni fase `refining` riparte da zero, per mostrare solo il nuovo testo (le revisioni precedenti restano nella cronologia).
