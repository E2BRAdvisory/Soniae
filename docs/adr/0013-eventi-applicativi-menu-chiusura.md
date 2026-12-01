# ADR 0013 — Eventi applicativi, menu nativo e handshake di chiusura

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | TR-04, TR-05, NFR (resilienza: nessuna perdita di testo) |
| Devia dalla specifica? | No: estende l'elenco degli eventi di TR-04 (quattro eventi in più, non pipeline) e precisa il comportamento delle finestre di TR-05 |

## Contesto

TR-04 fissa quattro eventi della pipeline. L'interfaccia di M4 ha bisogno di altro: un menu nativo, un modo per salvare la bozza prima che l'app si chiuda, uno stato condiviso tra la Main Studio Window e la Model Matrix Window (due WebView separate) e il ripristino dello stato dopo un ricaricamento della WebView.

Chiudere l'app mentre l'autore ha una bozza non ancora salvata (autosave a 3 s) non deve perdere testo. Il backend non vede l'editor: deve chiedere al frontend di salvare e aspettare la risposta senza bloccare il thread principale, perché la WebView ha bisogno di quel thread per rispondere.

## Decisione

### Eventi (estensione di TR-04)

Dichiarati in `internal/services/events.go` e registrati con `RegisterEvent` ([ADR 0011](0011-contratto-eventi-tipizzato.md)). I nomi e i payload sono un contratto con `frontend/src/lib/events.ts`.

| Evento | Payload | Quando |
| --- | --- | --- |
| `soniae:app:flush` | `{ token }` | L'app sta per chiudersi: il frontend salva ciò che è in sospeso e risponde con `AppService.FlushDone`. |
| `soniae:menu` | `{ action }` | Una voce del menu nativo da gestire nel frontend: `new_project`, `open_project`, `close_project`, `save_version`, `toggle_focus` e, dal M6 e M8, `search`, `toggle_navigator`, `toggle_inspector`, `shortcuts`. |
| `soniae:config:changed` | `{}` | Dopo ogni modifica riuscita di provider, chiavi API o matrice dei ruoli. |
| `soniae:project:changed` | `{ open, path, title }` | Dopo creazione, apertura e chiusura del progetto e dopo un cambio di titolo. `path` e `title` sono vuoti se `open` è `false`. |
| `soniae:ui:prefs` | `{ prefs }` | Dopo `AppService.SetUIPrefs`: ogni finestra applica le nuove preferenze dell'interfaccia (tema, tipografia dell'editor). Vedi [ADR 0006](0006-config-applicativa.md). |

### AppService

Servizio Wails in `internal/services/app_service.go`, dietro il quale sta lo `Shell` (non è un servizio: i suoi metodi non sono binding).

- `GetUIPrefs()` e `SetUIPrefs(prefs)` leggono e salvano le preferenze dell'interfaccia in `config.json` (campo `ui`, [ADR 0006](0006-config-applicativa.md)). `SetUIPrefs` risponde `invalid_input` se un valore è fuori dai limiti.
- `OpenModelMatrix()` apre la finestra Model Matrix (`/#/matrix`) o la porta in primo piano. Chiudendola la finestra viene distrutta e la chiamata successiva la ricrea.
- `FlushDone(token, saved)` risponde a `soniae:app:flush`. Un token sconosciuto, scaduto o vuoto è ignorato.
- `QuitWithoutSaving()` esce senza un nuovo flush: è la scelta esplicita dell'autore dopo un salvataggio fallito. Il progetto viene comunque chiuso (checkpoint WAL, job annullati).

Il metodo di progetto `ProjectService.GetOpenProject()` restituisce `{ path, title }` o `null` se non c'è un progetto aperto (non è un errore): serve a ripristinare lo stato dopo un ricaricamento della WebView.

### closeGate (handshake di chiusura)

Implementato in `internal/services/app_close.go`.

1. Il primo tentativo di chiusura è annullato (veto). Gli ingressi sono due: l'hook `WindowClosing` della finestra principale (pulsante di chiusura, Alt+F4) e l'opzione `ShouldQuit` dell'applicazione (Cmd+Q, voce «Esci»). Wails li tratta come percorsi distinti, quindi entrambi passano dallo stesso gate.
2. Il gate emette `soniae:app:flush {token}` e attende `FlushDone` per al massimo 3 s (`flushTimeout`). La richiesta non blocca mai: parte in una goroutine, perché Wails la chiama dal thread principale e la WebView ne ha bisogno per rispondere.
3. `saved=true`: il gate chiude il progetto (job annullati, checkpoint del WAL, [ADR 0002](0002-file-soniae-wal.md)) ed esce davvero.
4. `saved=false`: l'uscita è annullata e il gate torna a riposo. L'app resta aperta e il frontend mostra il dialogo «Modifiche non salvate» con «Esci comunque» (→ `QuitWithoutSaving`) e «Annulla».
5. Nessuna risposta entro 3 s: il frontend è considerato assente e l'app esce, con un avviso nel log. Il frontend risponde da sé dopo 2,5 s (`FLUSH_TIMEOUT_MS` in `frontend/src/app/appActions.ts`) con `saved=false` se il salvataggio è ancora in corso, così l'autore non perde il testo per un salvataggio lento.
6. Senza un progetto aperto non c'è nulla da salvare: il flush non viene emesso.
7. I tentativi che arrivano mentre il flusso è in corso sono annullati senza avviarne un secondo. A flusso concluso ogni tentativo è permesso, quindi l'uscita non rientra nel gate.

Il frontend risponde `saved=true` solo se bozza, beat e moduli sono davvero salvati; un conflitto non risolto vale `saved=false`.

### Menu nativo e finestre

- Il menu è in italiano (File, Modifica, Vista, Finestra; su macOS anche il menu «Soniae»). Le voci personalizzate sono in `internal/services/app_menu.go`: «Nuovo progetto…» (Cmd/Ctrl+N), «Apri progetto…» (Cmd/Ctrl+O), «Chiudi progetto», «Salva versione» (Cmd/Ctrl+S), «Modalità Focus» (Cmd/Ctrl+Maiusc+Invio), «Model Matrix» (Cmd/Ctrl+Maiusc+M). Dal M6 e M8 il menu Vista ha anche «Cerca nel libro…» (Cmd/Ctrl+Maiusc+F, azione `search`), «Mostra o nascondi Navigator» (Cmd/Ctrl+Maiusc+1, `toggle_navigator`) e «Mostra o nascondi Inspector» (Cmd/Ctrl+Maiusc+2, `toggle_inspector`), e un menu «Aiuto» con «Scorciatoie da tastiera» (Cmd/Ctrl+/, `shortcuts`). Gli acceleratori evitano quelli di sistema di macOS (Cmd+Maiusc+3/4/5) e la tastiera di Milkdown (Mod-Alt-0..6, Mod-Maiusc-7/8/9, Mod-Maiusc-B). Il registro delle scorciatoie del frontend è in [ADR 0019](0019-focus-scorciatoie-preferenze-ui.md). Le voci Modifica servono all'editor dentro la WebView.
- «Model Matrix» è gestita da Go (`AppService.OpenModelMatrix`) e non arriva al frontend. Le altre azioni portano in primo piano la finestra principale ed emettono `soniae:menu`.
- La finestra Model Matrix **non ascolta** `soniae:menu` né `soniae:app:flush`: non ha bozze, e una sua risposta anticipata a `FlushDone` farebbe chiudere l'app prima che l'editor abbia salvato. Ascolta solo `soniae:config:changed` per ricaricare provider e ruoli.
- Il colore di sfondo delle finestre segue il tema scelto nelle preferenze: `services.ResolveDark` fa vincere `light` e `dark`, mentre `system` (e qualunque altro valore) segue il tema di sistema. `WindowBackground` dà crema `#faf8f4` per il chiaro e `#121212` per lo scuro, per evitare il lampo chiaro all'avvio in tema scuro. `Env.IsDarkMode` esiste solo dopo l'avvio dell'app: la finestra nasce con il colore chiaro e `ApplicationStarted` lo corregge; `frontend/index.html` colora la pagina con `prefers-color-scheme` o, se l'ultima esecuzione ha salvato un tema esplicito (chiave `soniae-mode` in `localStorage`), con quello.

## Alternative considerate

- **Salvare solo con l'autosave a 3 s e chiudere subito:** può perdere gli ultimi secondi di testo.
- **Attendere senza limite il frontend:** una WebView bloccata impedirebbe all'app di chiudersi.
- **Chiudere comunque dopo un salvataggio fallito:** perde testo senza che l'autore possa decidere.
- **Far rispondere al flush anche la Model Matrix:** la prima risposta vince e l'app potrebbe chiudersi prima del salvataggio dell'editor.
- **Menu gestito interamente nel frontend:** impossibile per la voce che apre una seconda finestra nativa; le scorciatoie native funzionano anche con il focus fuori dalla WebView.

## Conseguenze

- Un frontend che non risponde fa attendere l'uscita fino a 3 s.
- Se il salvataggio fallisce l'app resta aperta finché l'autore sceglie. Un job in corso viene annullato solo all'uscita effettiva.
- Gli eventi nuovi sono parte del contratto: nomi, payload e `MENU_ACTIONS` in `frontend/src/lib/events.ts` si modificano insieme a `events.go`.
- Limite di verifica: il flusso di uscita è coperto da test con binding simulati (`internal/services/app_close_test.go`, `frontend/src/app/appActions.test.ts`), non provato con la finestra nativa. Vedi [verifica dell'MVP](../verifica-mvp.md).
