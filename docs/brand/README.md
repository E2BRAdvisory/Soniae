# Identità visiva di Soniae

Brand kit dell'app: sorgenti vettoriali, palette, tipografia e regole d'uso. Le decisioni sono in [ADR 0020](../adr/0020-identita-visiva.md); i riferimenti originali (linee guida e banner) sono in [`assets/`](../../assets).

<p align="center"><img src="png/soniae-lockup.png" alt="Soniae — Stories, thoughtfully crafted." width="560" /></p>

## Payoff

- **Principale:** «Stories, thoughtfully crafted.»
- **Esteso:** «Your stories, carefully crafted in their voice.»

I payoff restano in inglese perché fanno parte del marchio; l'interfaccia resta in italiano.

## Il simbolo

Un libro aperto, un pennino e una staffa a U che lega i due lati (Writer ↔ Reviewer) formando una S stilizzata. I colori dicono i ruoli: la pagina e il lato sinistro in navy (l'autore), la pagina destra in ambra, il lato destro in corallo (gli LLM che lavorano con lui), il pennino che li unisce.

| File | Uso |
| --- | --- |
| `soniae-mark.svg` | Simbolo a colori su fondi chiari |
| `soniae-mark-reverse.svg` | Simbolo su fondo navy (pagina pergamena, staffa crema pesca) |
| `soniae-mark-mono.svg` | Una sola tinta: `currentColor`, per stampa, incisioni e icone di sistema monocrome |
| `soniae-appicon.svg` | Icona dell'app: quadrato arrotondato navy con il simbolo reverse, margini della griglia macOS |
| `soniae-appicon-square.svg` | Icona a pieno campo (apple-touch-icon e superfici che arrotondano da sé) |
| `soniae-document.svg` | Icona del documento (DMG) |
| `soniae-lockup.svg`, `soniae-lockup-reverse.svg` | Simbolo, wordmark e payoff; il testo è convertito in tracciati |
| `favicon.svg` | Favicon, con la variante scura per `prefers-color-scheme: dark` |
| `dmg-background.svg` | Sfondo della finestra del DMG (540×380) |

Nell'app il simbolo è il componente `frontend/src/brand/SoniaeMark.tsx` (SVG in linea, varianti `color`, `reverse`, `mono` e `auto`, che segue il tema). Se cambi la geometria, aggiorna insieme gli SVG di questa cartella e il componente.

## Palette

| Colore | Hex | Ruolo |
| --- | --- | --- |
| Navy-Indigo profondo | `#111C33` | Testo e primario nel tema chiaro; sfondo del tema scuro |
| Ambra dorata | `#E09F3E` | Primario nel tema scuro, evidenziazioni, accenti |
| Corallo caldo | `#E06D53` | Secondario nel tema scuro, accento del simbolo |
| Crema pesca | `#F9E8D9` | Superfici calde, simbolo reverse |
| Bianco pergamena | `#FAF9F6` | Sfondo del tema chiaro; testo del tema scuro |

Ambra e corallo puri non raggiungono 4,5:1 sui fondi chiari (2,2:1 e 3,1:1): per il testo nel tema chiaro si usano le tinte scure `#8A5410` (ambra, 5,9:1) e `#A8432E` (corallo, 5,7:1). Sul navy ambra (7,4:1), corallo (5,2:1), crema (14,2:1) e pergamena (16,1:1) vanno bene per il testo. Il test `frontend/src/app/theme.test.ts` verifica tutti i colori di testo del tema.

## Tipografia

- **Interfaccia e wordmark:** Inter (variabile), sans geometrica.
- **Prosa, editor e titoli editoriali:** Source Serif 4 (variabile), con il corsivo.

Entrambi i font sono OFL e sono inclusi nell'app (`@fontsource-variable`, solo latino e latino esteso, circa 320 kB): niente rete, stesso aspetto su tutti i sistemi. Le regole `@font-face` sono in `frontend/src/brand/fonts.ts`.

## Regole d'uso

- Lascia intorno al simbolo uno spazio libero pari almeno alla larghezza del pennino.
- Simbolo a colori solo su pergamena, bianco o crema; su navy usa la versione reverse; su foto o fondi di altri colori usa la versione mono.
- Non deformare, ruotare o ricolorare le parti del simbolo, e non aggiungere ombre o contorni.
- Sotto i 24 px preferisci il simbolo senza wordmark.

## Rigenerare i raster

```sh
docs/brand/render.sh                 # richiede rsvg-convert (brew install librsvg); iconutil su macOS
task -d . common:generate:icons      # icons.icns, icon.ico e Assets.car da build/appicon.png e build/appicon.icon
```

`render.sh` scrive `build/appicon.png`, l'SVG di `build/appicon.icon`, le icone Linux in `build/linux/icons`, sfondo e icona documento del DMG, i favicon in `frontend/public` e le anteprime in `docs/brand/png`. Non gira in CI: i file prodotti si committano.
