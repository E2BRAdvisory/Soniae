# ADR 0003 — Editor Milkdown/Crepe e streaming nel canvas

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | TR-01, FR-03.2 |
| Devia dalla specifica? | No: conferma TR-01 contro il diagramma (TipTap) |

## Contesto

Il diagramma indica TipTap, la specifica (TR-01) Milkdown. Il testo AI e quello dell'autore devono confrontarsi senza differenze spurie di formattazione.

## Decisione

- Editor Milkdown/Crepe (`@milkdown/crepe`, `@milkdown/kit` 7.20), ridotto alle funzioni per la prosa: niente tabelle, LaTeX, immagini. Si carica in modo differito (`lazy` in `frontend/src/features/editor/EditorPane.tsx`): Milkdown sta in un chunk separato e non pesa sul bundle iniziale.
- Il Markdown canonico sta in `content_md`. Una funzione unica `canonicalize()` (`frontend/src/lib/canonicalize.ts`) normalizza testo AI, bozze e i due lati del diff. Usa il parser e il serializer di Milkdown con i preset CommonMark e GFM, quindi il risultato è ciò che l'editor riscriverebbe. Un editor headless è creato alla prima chiamata. Non si salva una bozza identica a quella caricata.
- Lo streaming (FR-03.2) avviene nel canvas dell'editor, in una vista «Proposta AI» in sola lettura accanto alla bozza dell'autore. La proposta è mostrata con un renderer leggero e lineare (`frontend/src/lib/miniMarkdown.ts`: paragrafi, titoli, citazioni, elenchi, righe, enfasi, grassetto, codice in linea), non con `@milkdown/plugin-streaming`: il testo è solo visualizzato, mai modificato né salvato da lì, e non serve una seconda istanza di Milkdown. Il testo salvato resta quello canonico del backend.
- La bozza dell'autore resta in sola lettura da «Genera» fino ad «Accetta» o «Scarta». Il blocco scatta nel clic stesso, prima del salvataggio in sospeso. Se la partenza è rifiutata, la generazione fallisce o è annullata, o l'accettazione risponde `stale_base`, la bozza si sblocca subito.
- Alcuni modelli separano i paragrafi con un solo a capo, che CommonMark unisce in un paragrafo. `frontend/src/lib/paragraphs.ts` trasforma in paragrafi i testi che hanno a capo singoli tra righe di prosa e nessuna riga vuota. Elenchi, citazioni, titoli, righe, tabelle e codice non si toccano; un testo che ha già una riga vuota resta com'è.

## Alternative considerate

- TipTap: diverge dalla specifica.
- Streaming in un pannello separato: allontana il testo proposto dal punto in cui lo si valuta.
- `@milkdown/plugin-streaming` per la proposta: una seconda istanza di Milkdown per un testo che non si modifica.

## Conseguenze

- `canonicalize()` va applicata ovunque si confrontino o si salvino testi. Importa Milkdown: dal codice di avvio si importa in modo differito.
- Verificato in M4 (`frontend/src/lib/canonicalize.test.ts`): Milkdown **conserva il marcatore di enfasi** dell'autore (`*uno*` e `_due_` restano distinti) e **normalizza «-» in «*»** negli elenchi puntati. Due testi che differiscono solo per questi caratteri restano diversi dopo `canonicalize()` o, per gli elenchi, vengono uniformati: il diff di M6 ne deve tenere conto per non mostrare modifiche spurie.
- Il blocco della bozza durante il job impedisce modifiche concorrenti, ma l'autore non può scrivere nella scena mentre il job gira.
- Il blocco esiste solo nel frontend. Il backend non lo impone (`SaveDraft` funziona anche durante il job) e non perde mai testo: il job lavora sulla snapshot presa all'avvio e `AcceptMerge` rifiuta con `stale_base` se la bozza è cambiata dopo di essa. Vedi [ADR 0007](0007-diff-merge.md).
- Il renderer leggero non è un parser Markdown completo: ciò che non riconosce si mostra come testo. Non incide sul testo salvato.
