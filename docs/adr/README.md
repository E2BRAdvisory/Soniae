# Architecture Decision Record

Le decisioni che precisano o si discostano da `Context/Specifiche.md` si registrano qui. La specifica non si modifica. Uno stato diventa «Accettata» solo su istruzione dell'utente.

Ogni ADR ha: tabella con stato, data, requisiti interessati e deviazione dalla specifica; poi Contesto, Decisione, Alternative considerate, Conseguenze.

| ADR | Titolo | Stato |
| --- | --- | --- |
| [0001](0001-toolchain.md) | Toolchain | Accettata |
| [0002](0002-file-soniae-wal.md) | File `.soniae`, WAL e istanza singola | Accettata |
| [0003](0003-editor.md) | Editor Milkdown/Crepe e streaming nel canvas | Accettata |
| [0004](0004-working-copy.md) | Working copy della scena (`scene_drafts`) | Accettata |
| [0005](0005-integrazioni-schema.md) | Integrazioni allo schema TR-03 | Accettata |
| [0006](0006-config-applicativa.md) | Configurazione applicativa e segreti | Accettata |
| [0007](0007-diff-merge.md) | Diff e merge a blocchi | Accettata (parte backend `AcceptMerge`; diff frontend proposto) |
| [0008](0008-rolling-summary.md) | Rolling summary | Proposta |
| [0009](0009-budget-token.md) | Budget dei token | Accettata |
| [0010](0010-export.md) | Export | Proposta |
| [0011](0011-contratto-eventi-tipizzato.md) | Contratto eventi tipizzato con `RegisterEvent` | Accettata |
| [0012](0012-reasoning-e-adattamento-parametri.md) | Reasoning dei modelli e adattamento dei parametri | Accettata |
| [0013](0013-eventi-applicativi-menu-chiusura.md) | Eventi applicativi, menu nativo e handshake di chiusura | Accettata |

Documenti collegati: [baseline delle prestazioni](../baseline-prestazioni.md), [verifica dell'MVP](../verifica-mvp.md).
