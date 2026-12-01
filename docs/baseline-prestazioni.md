# Baseline delle prestazioni (M0, M4, M4e e M10)

Misure di avvio e memoria su macOS arm64 (Darwin 27.2): M0 e M4 del 2026-11-28, M4e del 2026-11-30. Servono da riferimento per i milestone successivi. Le sezioni «Metodo» e «Risultati» descrivono M0; M4 è più sotto.

## Metodo

- Bundle di produzione (`task package`, `bin/soniae.app`).
- Sonda `SONIAE_STARTUP_PROBE` (`startup_probe.go`): stampa i millisecondi dall'init del processo all'evento `WindowRuntimeReady` della finestra principale. Chiamata «ready interno».
- «Wall»: tempo misurato dall'esterno fino alla finestra pronta.
- RSS misurata 4 s dopo il ready, separando il processo Soniae dagli helper WebKit (WebContent, GPU, Networking).
- Tre avvii consecutivi.
- Contenuto della pagina: solo una card MUI con il risultato di `Ping` (bundle JS 387 kB, 124 kB gzip).

## Risultati

| Run | Ready interno | Wall | RSS processo | Helper WebKit | Totale |
| --- | --- | --- | --- | --- | --- |
| 1 (primo avvio, cache fredde) | 849 ms | 1233 ms | 114 MB | 96 MB (WebContent 56, GPU 26, Networking 14) | 210 MB |
| 2 | 519 ms | 584 ms | 100 MB | 84 MB | 184 MB |
| 3 | 373 ms | 409 ms | 105 MB | 84 MB | 190 MB |

## Lettura rispetto agli NFR

- **Avvio a freddo < 600 ms:** a cache calde (run 2 e 3) rientra. Il primo avvio dopo la compilazione (run 1) no, con 849 ms interni e 1233 ms di wall.
- **RAM a riposo < 120 MB:** la RSS del solo processo Go sta tra 100 e 114 MB, poco sotto la soglia. Include però pagine condivise dei framework WebKit e AppKit mappati. Con gli helper WebKit il totale è 184–210 MB.
- La pagina di M0 è quasi vuota: i numeri crescono con editor, store e Story Bible.

## Misura M4 (frontend MVP)

Stesso metodo di M0: pacchetto di produzione (`task package`), sonda `SONIAE_STARTUP_PROBE`, tre avvii consecutivi **senza progetto aperto**. La pagina ora è l'interfaccia completa (Navigator, editor in caricamento differito, Inspector, Model Matrix).

| Run | Ready interno | Wall | RSS processo | Helper WebKit | Totale |
| --- | --- | --- | --- | --- | --- |
| 1 | 220 ms | 553 ms | 108 MB | 95 MB (WebContent 60, GPU 25, Networking 10) | 203 MB |
| 2 | 202 ms | 220 ms | 107 MB | 95 MB | 203 MB |
| 3 | 206 ms | 245 ms | 108 MB | 95 MB | 203 MB |

Altre misure:

- Bundle `.app`: 20 MB.
- Bundle JS iniziale: circa 579 kB (181 kB gzip), con Milkdown in un chunk separato caricato solo all'apertura di una scena (M0: 387 kB, 124 kB gzip).
- Aggiornamento dell'interfaccia per ogni lotto dello streaming, misurato in jsdom: media 0,38 ms, massimo 2,84 ms. Non è misurato nella WebView reale.

### Lettura rispetto a M0 e agli NFR

- **Avvio a freddo < 600 ms:** rispettato in tutti e tre gli avvii, anche il primo (553 ms di wall, 220 ms interni; in M0 il primo avvio faceva 1233 ms di wall). Il margine del primo avvio è però stretto.
- **RAM a riposo < 120 MB:** rispettata dal solo processo (107–108 MB, in M0 100–114 MB). Il totale con gli helper WebKit (203 MB) no, ma la definizione della metrica resta aperta (vedi sotto).
- **Rendering dei token < 16 ms:** rispettato in jsdom (massimo 2,84 ms). Va ancora verificato nella WebView nativa.
- Rispetto a M0 il bundle JS cresce di circa 190 kB, mentre il totale della memoria (203 MB) è più alto di 13–19 MB rispetto ai run 2 e 3 di M0 (184 e 190 MB) e più basso di 7 MB rispetto al run 1 (210 MB).

## Misura M4e

Misurata durante l'E2E di M4e ([verifica](verifica-mvp.md)), con tre avvii e la stessa sonda `SONIAE_STARTUP_PROBE`. Differenze di metodo rispetto a M4: la RSS è letta a circa 5,5 s dal ready (non 4 s) e il tempo wall non è stato misurato. Il rapporto non dice se l'app avesse un progetto aperto: il confronto con M4 non è quindi strettamente omogeneo.

| Run | Ready interno | RSS processo | Con helper WebKit |
| --- | --- | --- | --- |
| 1 | 359 ms | 107,7 MiB | 212 MiB |
| 2 | 228 ms | 108,1 MiB | 202 MiB |
| 3 | 215 ms | 107,5 MiB | 201 MiB |

- **Avvio a freddo &lt; 600 ms:** rispettato sul ready interno (215–359 ms); senza il wall non è confrontabile con i 553 ms del primo avvio di M4.
- **RAM a riposo &lt; 120 MB:** il solo processo resta a circa 108 MiB, come in M4 (107–108 MB). Con gli helper WebKit il totale è 201–212 MiB (M4: 203 MB). Le unità sono MiB qui e MB nelle misure precedenti.
- Il rendering dei token non è stato rimisurato nella WebView.

## Misura M10

Misurata il 2026-12-01 su macOS arm64 con `task package` e `SONIAE_STARTUP_PROBE`, con `HOME` temporanea e **senza progetto aperto**. La RSS è quella del solo processo Soniae, letta con `ps` 6 s dopo l'avvio; gli helper WebKit non sono stati misurati. Quattro avvii consecutivi, il primo subito dopo il pacchetto.

| Run | Ready interno | RSS processo |
| --- | --- | --- |
| 1 (subito dopo `task package`) | 841 ms | 108 MiB (110720 KiB) |
| 2 | 266 ms | 88 MiB (89920 KiB) |
| 3 | 329 ms | 100 MiB (102656 KiB) |
| 4 | 300 ms | 95 MiB (97264 KiB) |

Un avvio precedente, eseguito dal release-monitor dopo il pacchetto, aveva dato 649 ms.

Altre misure:

- Bundle `.app`: 21 MB.
- JS iniziale, non compresso e gzip: Main Studio con un progetto aperto 741 kB / 241 kB (prima della divisione del codice: 866 / 261), senza progetto 479 / 158, finestra Model Matrix 625 / 202. Le due finestre scaricano ognuna solo il proprio codice, e i dialog pesanti si caricano alla prima apertura.
- Il test del budget di rendering (16 ms per lotto, in jsdom) ora misura il tempo CPU del processo (`process.cpuUsage`) e non l'orologio: non cresce più quando i worker paralleli dei test si contendono il processore. Resta una misura in jsdom, non nella WebView reale.

### Lettura rispetto agli NFR

- **Avvio a freddo < 600 ms:** il primo avvio dopo una nuova compilazione lo supera (841 ms, e 649 ms nella misura del release-monitor), come già in M0. Gli avvii successivi rientrano con ampio margine (266–329 ms).
- **RAM a riposo < 120 MB:** la RSS del solo processo sta sotto la soglia in tutti i run (88–108 MiB). Con gli helper WebKit, non misurati qui, il totale era circa 200 MiB in M4 e M4e. La definizione della metrica resta aperta (vedi sotto).
- **Rendering dei token < 16 ms:** invariato, misurato solo in jsdom.

## Punto aperto

La metrica dell'NFR «RAM a riposo < 120 MB» va precisata: RSS del processo, footprint fisico o processo più helper WebKit. Finché non è decisa, i confronti con la soglia non sono conclusivi. La misura va ripetuta a ogni milestone con lo stesso metodo (nella misura M10 la RSS è letta a 6 s e gli helper WebKit non sono contati). La misura M4 non la risolve: riporta la RSS del processo e il totale con gli helper WebKit, non il footprint fisico.
