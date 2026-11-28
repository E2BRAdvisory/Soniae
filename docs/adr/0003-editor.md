# ADR 0003 — Editor Milkdown/Crepe e streaming nel canvas

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | TR-01, FR-03.2 |
| Devia dalla specifica? | No: conferma TR-01 contro il diagramma (TipTap) |

## Contesto

Il diagramma indica TipTap, la specifica (TR-01) Milkdown. Il testo AI e quello dell'autore devono confrontarsi senza differenze spurie di formattazione.

## Decisione

- Editor Milkdown/Crepe (`@milkdown/crepe`), ridotto alle funzioni per la prosa: niente tabelle, LaTeX, immagini.
- Il Markdown canonico sta in `content_md`. Una funzione unica `canonicalize()` (lo stesso serializer di Milkdown) normalizza testo AI, bozze e i due lati del diff. Non si salva una bozza identica a quella caricata.
- Lo streaming (FR-03.2) avviene nel canvas dell'editor, in una vista «Proposta AI» in sola lettura accanto alla bozza dell'autore. Durante un job la bozza della scena è bloccata.

## Alternative considerate

- TipTap: diverge dalla specifica.
- Streaming in un pannello separato: allontana il testo proposto dal punto in cui lo si valuta.

## Conseguenze

- `canonicalize()` va applicata ovunque si confrontino o si salvino testi.
- Il blocco della bozza durante il job impedisce modifiche concorrenti, ma l'autore non può scrivere nella scena mentre il job gira.
- Non ancora verificato: il comportamento di Crepe con `canonicalize()` è da provare in M4. Il piano riporta gli spike precedenti su Crepe in `.claude/roadmap/`, non rieseguiti in M0.
