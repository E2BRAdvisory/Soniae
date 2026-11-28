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

- Il Summarizer parte quando una scena diventa Approvata e scrive `summary` della scena.
- Il riassunto del capitolo si rigenera dai riassunti delle scene.
- Il packer usa i riassunti dei capitoli precedenti più quelli delle scene precedenti del capitolo corrente.

## Alternative considerate

- Riassumere a ogni salvataggio: costoso e instabile.
- Un solo riassunto cumulativo: si degrada a ogni passaggio.

## Conseguenze

- Una scena non approvata non entra nel riassunto.
- Se la scena torna modificabile, il riassunto va rigenerato.
- Non ancora implementato.
