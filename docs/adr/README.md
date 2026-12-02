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
| [0006](0006-config-applicativa.md) | Configurazione applicativa e segreti (con le preferenze dell'interfaccia) | Accettata |
| [0007](0007-diff-merge.md) | Diff e merge a blocchi | Accettata |
| [0008](0008-rolling-summary.md) | Rolling summary | Proposta |
| [0009](0009-budget-token.md) | Budget dei token | Accettata; [emendamento M4e](0009-budget-token.md#emendamento-m4e) e [emendamento M7](0009-budget-token.md#emendamento-m7) Proposta |
| [0010](0010-export.md) | Export | Proposta (implementata in M9); compatibilità con Word, Pages ed e-reader da verificare a mano |
| [0011](0011-contratto-eventi-tipizzato.md) | Contratto eventi tipizzato con `RegisterEvent` | Accettata |
| [0012](0012-reasoning-e-adattamento-parametri.md) | Reasoning dei modelli e adattamento dei parametri | Accettata |
| [0013](0013-eventi-applicativi-menu-chiusura.md) | Eventi applicativi, menu nativo e handshake di chiusura | Accettata |
| [0014](0014-estensione-review-report.md) | Estensione del ReviewReport | Proposta |
| [0015](0015-macchina-stati-scena-partial-draft.md) | Macchina a stati della scena e PARTIAL_DRAFT | Proposta |
| [0016](0016-approve-scene-e-summarizer.md) | ApproveScene e Summarizer | Proposta |
| [0017](0017-layout-main-studio-wireframe.md) | Layout del Main Studio secondo il wireframe | Proposta |
| [0018](0018-driver-anthropic-gemini-cache-consumo.md) | Driver Anthropic e Gemini, caching e consumo | Proposta |
| [0019](0019-focus-scorciatoie-preferenze-ui.md) | Focus, scorciatoie e preferenze dell'interfaccia | Proposta |
| [0020](0020-identita-visiva.md) | Identità visiva | Proposta |

Documenti collegati: [baseline delle prestazioni](../baseline-prestazioni.md), [verifica dell'MVP](../verifica-mvp.md).
