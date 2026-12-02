# ADR 0020 — Identità visiva

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-12-02 |
| Requisiti interessati | TR-01 (stack frontend), TR-05 (finestre), NFR (accessibilità, avvio a freddo) |
| Devia dalla specifica? | No: la specifica non fissa un'identità visiva |

## Contesto

Fino alla 1.0 icone, installer e favicon erano i segnaposto di Wails, e il tema MUI usava un blu generico con un tema scuro grigio. Le linee guida del marchio (`assets/image.jpeg`) e il banner (`assets/banner.jpeg`) definiscono simbolo, palette, tipografia e payoff. Servono asset per macOS, Windows e Linux, un tema che rispetti WCAG AA e una tipografia identica sui tre sistemi senza rete.

## Decisione

- **Sorgenti vettoriali in `docs/brand/`.** Il simbolo è ridisegnato in SVG (viewBox 1024) nelle varianti a colori, reverse e mono, più icona dell'app, icona documento, lockup con il testo in tracciati, favicon e sfondo del DMG. `docs/brand/render.sh` (strumento manuale, `rsvg-convert` e `iconutil`) produce i raster, che si committano; `task common:generate:icons` ne deriva `icons.icns`, `icon.ico` e `Assets.car`.
- **Palette.** Navy `#111C33`, ambra `#E09F3E`, corallo `#E06D53`, crema pesca `#F9E8D9`, pergamena `#FAF9F6` (`frontend/src/brand/brand.ts`). Tema chiaro su pergamena con primario navy; per il testo ambra e corallo diventano `#8A5410` e `#A8432E`, perché le tinte pure non arrivano a 4,5:1. Tema scuro su navy (superficie `#1A2742`) con primario ambra e secondario corallo. Il colore di fondo è lo stesso in `index.html`, nel tema e in `services.WindowBackground`, così all'avvio non c'è lampo. `frontend/src/app/theme.test.ts` verifica il contrasto di ogni colore di testo su entrambi i fondi di ogni schema.
- **Tipografia incorporata.** Inter per l'interfaccia e il wordmark, Source Serif 4 per la prosa dell'editor e i titoli h1–h4, entrambe OFL, da `@fontsource-variable`. Le regole `@font-face` (`frontend/src/brand/fonts.ts`) includono solo latino e latino esteso: circa 320 kB nel binario; gli altri alfabeti ricadono sui font di sistema.
- **Simbolo nell'interfaccia.** `SoniaeMark` è un SVG in linea (nessuna richiesta, nessun costo all'avvio), decorativo senza `title`, con una maschera per istanza. Compare nella schermata iniziale (con i due payoff), nella barra in alto e nella Model Matrix. Il pannello «Informazioni su Soniae» mostra l'icona e il payoff principale in `Description`. `application.Options.Icon` è impostata solo su Windows e Linux (icona della finestra): su macOS Wails la userebbe come icona del Dock durante l'esecuzione, sostituendo l'icona di Icon Composer (`Assets.car`, che segue gli aspetti chiaro, scuro e tinto) con un PNG statico, e il pannello prende comunque l'icona del bundle. I payoff sono marcati `lang="en"` per gli screen reader.
- **Payoff in inglese.** «Stories, thoughtfully crafted.» e «Your stories, carefully crafted in their voice.» fanno parte del marchio e non si traducono; il resto dell'interfaccia resta in italiano.
- **Sfondo del DMG chiaro.** Le etichette delle icone nella finestra di un DMG sono scure: su navy non si leggerebbero, quindi lo sfondo è pergamena con le bande del banner in un angolo.

## Alternative considerate

- **Font di sistema:** nessuna dipendenza, ma aspetto diverso su ogni sistema e nessuna serif editoriale garantita su Linux.
- **Font da una CDN:** viola il principio local-first.
- **Tema scuro neutro con soli accenti del marchio:** meno coerente con il banner e con l'icona.
- **Generare i raster in CI:** aggiunge `librsvg` ai runner per file che cambiano di rado.

## Conseguenze

- Cambiare il simbolo significa aggiornare gli SVG di `docs/brand`, `SoniaeMark.tsx`, rieseguire `render.sh` e `task common:generate:icons`.
- Un colore di testo nuovo nel tema deve superare `theme.test.ts`.
- I font aggiungono circa 320 kB al frontend incorporato; l'avvio a freddo va rimisurato (`SONIAE_STARTUP_PROBE`).
- **Da verificare a mano:** icona nel Dock e nel Finder in tema chiaro e scuro (`Assets.car` di macOS 26), pannello «Informazioni su Soniae», sfondo del DMG con le posizioni delle icone di `wails3 tool package`, icone su Windows (installer NSIS) e Linux (AppImage, `.deb`).
