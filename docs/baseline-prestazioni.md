# Baseline delle prestazioni (M0)

Prima misura di avvio e memoria, presa il 2026-11-28 su macOS arm64 (Darwin 27.2). Serve da riferimento per i milestone successivi, non come verifica degli NFR.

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

## Punto aperto

La metrica dell'NFR «RAM a riposo < 120 MB» va precisata: RSS del processo, footprint fisico o processo più helper WebKit. Finché non è decisa, i confronti con la soglia non sono conclusivi. La misura va ripetuta a ogni milestone con lo stesso metodo.
