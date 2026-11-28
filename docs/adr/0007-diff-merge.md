# ADR 0007 — Diff e merge a blocchi

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | FR-04.2 |
| Devia dalla specifica? | No |

## Contesto

L'autore accetta o rifiuta a blocchi il testo proposto dall'AI. L'AI non sovrascrive mai il testo umano.

## Decisione

- Diff nel frontend con `diff` (jsdiff) e opzione `intlSegmenter` per gli apostrofi. Blocchi = paragrafi, dettaglio a parola. Entrambi i lati passano da `canonicalize()` (ADR 0003).
- La base è la snapshot presa all'avvio del job: coincide con la bozza perché questa è bloccata durante il job.
- L'accettazione parziale produce un Markdown fuso, inviato a `StudioService.AcceptMerge(sceneID, baseRevisionID, mergedMD)`. Il backend verifica che la base sia ancora attiva, crea una revisione `human` e la rende attiva.

## Alternative considerate

- Diff nel backend Go: più round-trip per un'operazione interattiva.
- Diff a livello di carattere: troppo rumoroso per la prosa.

## Conseguenze

- Concorrenza ottimistica: se la base non è più attiva, l'accettazione fallisce e l'autore deve rivedere il diff.
- Proposta: `AcceptMerge` non esiste ancora. Il supporto di `intlSegmenter` in jsdiff va verificato.
