# ADR 0016 — ApproveScene e Summarizer

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-30 |
| Requisiti interessati | FR-01.3, FR-02.3, FR-03.1, TR-03 |
| Devia dalla specifica? | No: emenda ADR 0008, si collega ad ADR 0004 |

## Contesto

ADR 0008 dice che il Summarizer parte quando la scena diventa Approvata, ma non definisce il punto d'ingresso. Il diagramma `Context/Flusso.excalidraw` mostra «Approva & Aggiorna Rolling Summary». Prima di M5 `StudioService` non aveva un metodo `ApproveScene`: lo stato `approved` si impostava solo con `UpdateNode`.

## Decisione

Implementato in M5.

- `StudioService.ApproveScene(sceneID, revisionID)` restituisce `ApproveSceneResult{node, revision, summaryJobId}`. Porta la scena a `approved` con una sola transazione (`Store.ApproveScene`, che riusa `updateNodeTx` di `UpdateNode`) e snapshot `human` (ADR 0004) del testo approvato.
- `revisionID` è la revisione **attiva** che l'autore ha visto (stringa vuota se la scena non ne ha). Se la revisione attiva è un'altra, errore `stale_base` e non cambia nulla. Se sulla scena gira già un job, `scene_busy`: la scena si prenota prima dell'approvazione, così nessuna pipeline parte tra approvazione e riassunto.
- Poi parte in background un job Summarizer (stesso registro dei job, cancellabile con `CancelJob`; `PipelineMode` `summarize`, non valido come input di `RunScenePipeline`). Ha una sola fase `assembling` e termina con `soniae:pipeline:stage` `completed` oppure `soniae:pipeline:error`. Produce `{summary, facts[]}`: scrive `summary` della scena e rigenera quello del capitolo dai riassunti delle scene approvate (ADR 0008).
- Uscire da `approved` azzera il riassunto della scena e quello del capitolo (ADR 0008).
- Nessuna modifica automatica alla Story Bible: i `facts` **non vengono persistiti** (nessuna colonna, nessuna tabella). Esistono solo in `JobInfo.facts`, in memoria finché il job resta tra gli ultimi 50, e la UI li mostra all'autore. Non entrano nel contesto del Writer.
- L'FTS è già aggiornato dalla snapshot (`manuscript_fts`, stessa transazione della revisione).
- Se il Summarizer fallisce (`summary_invalid_json` dopo un tentativo in più, `context_overflow`, errori del provider), la scena resta `approved` e il riassunto risulta mancante; il packer salta le scene e i capitoli senza riassunto. Il backend non vieta di richiamare `ApproveScene` su una scena già approvata, e in quel caso il job riparte; l'interfaccia disabilita però il pulsante sulle scene approvate (`ApproveSection.tsx`), quindi di norma l'autore la riporta prima a una bozza.
- Il Reviewer e il Summarizer non tagliano mai il prompt (a differenza del Writer, ADR 0009): se testo, schede e rubrica non entrano nel budget del modello, l'errore è `context_overflow` prima della chiamata al provider.
- Il Reviewer produce un solo `ReviewReport` per passata (ADR 0014); in Auto-Refine il Writer riparte con le direttive del report e, a ogni nuova fase `refining`, il buffer di streaming della UI si azzera.
- `ListRevisionReviews(sceneID)` restituisce i report salvati di ogni revisione della scena, dal più recente.

## Alternative considerate

- Riassumere a ogni salvataggio: già scartato in ADR 0008.
- Aggiornare la Bible con i `facts`: contraddice l'invariante che l'AI non scrive al posto dell'autore.
- Approvare e riassumere in una sola chiamata sincrona: blocca la UI sulla chiamata al provider.

## Conseguenze

- L'approvazione non dipende dalla disponibilità del Summarizer.
- `UpdateNode` con `status` `approved` resta possibile e crea la snapshot, ma non avvia il Summarizer: la UI usa `ApproveScene`.
- Se l'app si chiude durante il job, i job sono annullati e il riassunto manca (vedi sopra).
- Da confermare: i `facts[]` non toccano la Bible e non sono persistiti.
