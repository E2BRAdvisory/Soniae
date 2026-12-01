# ADR 0017 — Layout del Main Studio secondo il wireframe

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-30 |
| Requisiti interessati | TR-05, FR-01.3, FR-04.1 |
| Devia dalla specifica? | No: precisa TR-05 (schema `Context/UI-Wireframe.excalidraw`) |

## Contesto

TR-05 descrive la Main Studio Window a tre pannelli (Navigator, Editor/Diff, Inspector Revisore). Il wireframe `Context/UI-Wireframe.excalidraw` aggiunge barre e dettagli che la UI attuale non ha.

## Decisione

- **Beat bar** sopra l'editor: «BEAT SCENA a.b», chip delle schede taggate (aprono la scheda), pulsante di generazione, «Write + Review» e Stop, titolo «Capitolo N — Scena M (Revisione vK)».
- **Status bar** in fondo alla finestra, al posto di `StatsBar`: parole della scena e del libro, modello del Writer e del Reviewer, «Salvato Xs fa».
- **Navigator**: sezione Story Bible con i conteggi per categoria; il clic apre la vista Bible filtrata.
- **Top bar**: «Progetto: nome.soniae» e i pulsanti «Diff v1/v2», «Export» e «Write + Review», **visibili ma disabilitati**, con un tooltip che indica la milestone (M5 Write + Review, M6 Diff, M9 Export).
- **Stato delle scene** nel Navigator con icone ●◐○ e badge OK/Rev/Bozza; l'etichetta completa va in `aria-label`.
- Il testo parziale di un job annullato compare come proposta (ADR 0015).

## Alternative considerate

- Nascondere i pulsanti non ancora attivi: l'autore non scopre cosa arriverà.
- Rimandare il layout a M5: M5 e M6 dovrebbero poi rifare la disposizione.

## Conseguenze

- Tre pulsanti sono visibili ma inattivi finché non arrivano M5, M6 e M9. Aggiornamento: «Write + Review» è attivo dalla M5 e «Diff v1/v2» dalla M6 (confronta le ultime due versioni della scena); resta disabilitato solo «Export» (M9). Aggiornamento M9: anche «Export» è attivo e apre il dialog «Esporta manoscritto» ([ADR 0010](0010-export.md)). Dal M8 la top bar ha anche i pulsanti di ricerca, Preferenze e Scorciatoie ([ADR 0019](0019-focus-scorciatoie-preferenze-ui.md)).
- Cambiano i test frontend di Navigator, EditorPane, ProposalFlow e degli store coinvolti.
- Il diagramma resta un riferimento: dove diverge dalla specifica vale la specifica.
