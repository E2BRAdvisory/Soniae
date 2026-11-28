# ADR 0010 — Export

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | FR-04.3 |
| Devia dalla specifica? | No |

## Contesto

L'export deve essere pure-Go, con poche dipendenze e senza CGO.

## Decisione

- `goldmark` (AST) e writer propri.
- DOCX: OOXML minimale in `archive/zip`.
- EPUB 3 (nav, OPF, XHTML) in `archive/zip`.
- Markdown concatenato.
- Frontespizio e indice generati.

## Alternative considerate

- Pandoc esterno: dipendenza non distribuibile nel binario unico.
- Librerie DOCX di terzi: più dipendenze e funzioni non necessarie.

## Conseguenze

- Il formato è limitato alle funzioni per la prosa, coerenti con l'editor (ADR 0003).
- Compatibilità con Word, Pages ed e-reader da verificare nel milestone dell'export.
- Non ancora implementato.
