# ADR 0019 — Focus, scorciatoie e preferenze dell'interfaccia

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-12-01 |
| Requisiti interessati | FR-04.1 (editor e Focus), FR-01.4 (ricerca), NFR (accessibilità) |
| Devia dalla specifica? | No: precisa FR-04.1 |

## Contesto

M8 aggiunge la modalità Focus, le scorciatoie da tastiera, il tema e la tipografia dell'editor, e un passaggio di accessibilità. Il menu nativo (ADR 0013) e la tastiera dentro la WebView possono catturare gli stessi tasti. Persistenza e tema sono in [ADR 0006](0006-config-applicativa.md), eventi e acceleratori del menu in [ADR 0013](0013-eventi-applicativi-menu-chiusura.md): questo ADR non li ripete e fissa il comportamento del frontend.

## Decisione

- **Focus** (`frontend/src/app/focusMode.ts`). Si attiva solo nella vista Manoscritto con una scena aperta (altrimenti il pulsante «Focus» è disabilitato e il tooltip lo dice). Nasconde le barre e lascia solo il testo; i blocchi diversi da quello con il cursore sono attenuati (`focusPlugins.ts`, una sola decorazione sul blocco corrente). Si esce con Esc, con «Esci da Focus» o con Cmd/Ctrl+Maiusc+Invio. Esc è del popup aperto, se ce n'è uno (dialog, menu, lista). Uscendo, il focus tastiera torna al pulsante «Focus». Nella `FocusBar` in alto a destra (visibile col mouse sull'angolo o con il focus tastiera, primo stop del Tab) stanno «Esci da Focus» e le parole; un errore di salvataggio o il motivo per cui «Genera» non è partito la tengono aperta. Il testo dell'autore non viene mai modificato dalle estensioni dell'editor.
- **Macchina da scrivere.** Preferenza `typewriter`: la riga del cursore resta circa a metà altezza del contenitore; con `prefers-reduced-motion: reduce` lo scorrimento non è animato.
- **Registro unico delle scorciatoie** (`frontend/src/lib/shortcuts.ts`). Un'unica tabella alimenta il riconoscimento dei tasti, i tooltip, `aria-keyshortcuts` e il dialog «Scorciatoie da tastiera». Le voci con un'`action` rispecchiano gli acceleratori del menu nativo e sono globali (`useGlobalShortcuts`, listener in fase di cattura); le altre sono di riferimento (formattazione Milkdown, tasti del Navigator) o gestite dove servono. `mod` è Cmd su macOS e Ctrl altrove. Un tasto tenuto premuto non ripete l'azione.
- **Doppia consegna.** Il menu nativo può catturare un tasto prima della WebView, che a sua volta ha il suo listener (nel build per browser il menu non esiste): `runLayoutAction` scarta la seconda consegna della stessa pressione.
- **Scorciatoie globali.** Cmd/Ctrl+/ (aiuto), +Maiusc+F (cerca nel manoscritto), +Maiusc+Invio (Focus), +Maiusc+1 e +Maiusc+2 (mostra o nascondi Navigator e Inspector). Cmd/Ctrl+Invio genera la bozza dall'editor ed è solo del frontend. Gli acceleratori evitano quelli di macOS (Cmd+Maiusc+3/4/5) e la tastiera di Milkdown.
- **Ricerca** (`SearchDialog`, `searchStore`): digitazione con attesa di 200 ms, ogni tasto invalida le richieste in volo, frecce e Invio per scegliere, salto alla scena. Usa `ProjectService.Search` (FTS5, ADR 0005).
- **Tema e tipografia.** `ThemeSync` applica il tema delle preferenze a MUI; finché il backend non risponde vale l'ultimo tema che MUI ha salvato (`soniae-mode`), così non c'è lampo. `uiPrefsStore` mostra subito l'anteprima mentre si trascina un cursore, salva alla conferma e torna all'ultimo valore confermato se il backend rifiuta. Le due finestre restano allineate con `soniae:ui:prefs`. Dialog «Preferenze»: tema, dimensione del testo (14–24 px), larghezza della colonna (600–1000 px), macchina da scrivere, con anteprima.
- **Accessibilità.** Link «Vai all'editor» come primo elemento focalizzabile (`SkipLink`, un pulsante: l'app instrada con l'hash dell'URL), annuncio per screen reader quando il Focus si attiva o disattiva (`FocusAnnouncer`, regione `aria-live` educata), nessuna transizione né scorrimento animato con `prefers-reduced-motion: reduce`, aggiunto e rimosso nel diff distinti anche da sottolineatura e barratura.

## Alternative considerate

- **Solo il menu nativo per le scorciatoie:** non esiste nel build per browser (E2E) e non copre tutto ciò che serve con il focus dentro l'editor.
- **Solo il listener nella WebView:** perde i tasti che il sistema cattura prima, e il menu non mostrerebbe gli acceleratori.
- **Tabelle separate per tasti, tooltip e aiuto:** si disallineano.
- **Nascondere le barre in Focus senza segnalare gli errori:** un salvataggio fallito passerebbe inosservato.

## Conseguenze

- Cambiare una scorciatoia significa toccare il registro del frontend e, se globale, l'acceleratore in `internal/services/app_menu.go`.
- Cmd/Ctrl+Maiusc+1 e +2 non entrano in conflitto con Milkdown né con le istantanee di macOS, ma restano da provare su Windows e Linux.
- **Da verificare:** Focus, scorciatoie e tema nella finestra Wails reale (menu nativo, ordine di consegna dei tasti, sfondo all'avvio): finora provati solo con test (`frontend/src/app/Focus.test.tsx`, `useGlobalShortcuts.test.tsx`, `ThemeSync.test.tsx`) e non nell'app in esecuzione. Vedi [verifica dell'MVP](../verifica-mvp.md#m6m8-da-verificare).
