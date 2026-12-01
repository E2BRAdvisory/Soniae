# ADR 0011 — Contratto eventi tipizzato con `RegisterEvent`

| Campo | Valore |
| --- | --- |
| Stato | Accettata (verificata dallo spike M0) |
| Data | 2026-11-28 |
| Requisiti interessati | TR-04, TR-02 |
| Devia dalla specifica? | No: realizza TR-04 con i tipi generati |

## Contesto

TR-04 fissa quattro eventi push Go → React con payload definiti. Serve che nomi e payload restino allineati tra Go e TypeScript.

## Decisione

- In `internal/services/events.go` si registrano gli eventi con `application.RegisterEvent[T]`: `soniae:pipeline:stage` (`PipelineStageEvent`), `soniae:writer:chunk` (`WriterChunkEvent`), `soniae:reviewer:report` (`ReviewerReportEvent`, con `domain.ReviewReport`), `soniae:pipeline:error` (`PipelineErrorEvent`).
- Il generatore dei binding (`task gen`) produce `frontend/src/bindings/events/index.ts` (costanti dei nomi) e una module augmentation di `Events.CustomEvents` di `@wailsio/runtime` in `frontend/src/bindings/github.com/wailsapp/wails/v3/internal/eventdata.d.ts`. Così `Events.On(nome)` ha il payload tipizzato.
- `frontend/src/lib/events.ts` espone `EVENTS` e `onEvent<E>()` tipizzato. I binding in `frontend/src/bindings` non si editano a mano.
- Nome e payload degli eventi sono un contratto: si cambiano insieme, lato Go e lato TS.

### Aggiornamento M7: `soniae:usage`

Dal M7 il contratto ha un quinto evento di pipeline (`internal/services/events.go`), registrato con `RegisterEvent` come gli altri.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:usage` | `UsageEvent` `{ jobId, sceneId, role, providerId, model, tokensIn, tokensOut, tokensCached, tokensCacheWrite, ttftMs, durationMs, at }` | Dopo ogni chiamata a un LLM del motore (Writer, Reviewer, Summarizer), anche se la scrittura in `llm_usage` è fallita. Solo conteggi e tempi, mai prompt o chiavi. Serve al consumo in tempo reale della Model Matrix. |

L'evento passa dalla stessa coda degli altri eventi di pipeline (`Listener.Usage`). `TestCritique` non lo emette. Gli eventi applicativi (`soniae:menu`, `soniae:ui:prefs` e gli altri) sono in [ADR 0013](0013-eventi-applicativi-menu-chiusura.md).

## Alternative considerate

- Eventi senza tipo con payload `any`: nessun controllo a compile time.
- Tipi TS scritti a mano: si disallineano.

## Conseguenze

- `PipelineStage` (`type string` con costanti) diventa un enum TS con un membro `$zero = ""`, da tenere presente nei confronti.
- `task check-gen` fallisce se i binding committati non corrispondono a quelli rigenerati.

## Verifica (spike M0)

Eseguita con successo: la generazione produce i file indicati sopra e `onEvent<E>()` compila con il payload tipizzato (`task ci` verde). Un test di runtime con eventi emessi dal backend non fa parte dello spike.
