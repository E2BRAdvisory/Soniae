# ADR 0006 — Configurazione applicativa e segreti

| Campo | Valore |
| --- | --- |
| Stato | Proposta (parzialmente implementata in M1) |
| Data | 2026-11-28 |
| Requisiti interessati | TR-01 (segreti), FR-02.1, FR-02.3, NFR (local-first) |
| Devia dalla specifica? | No |

## Contesto

Il file `.soniae` è pensato per essere condiviso o messo sotto git: non deve contenere endpoint privati né chiavi.

## Decisione

- Provider e matrice dei ruoli a livello di app in `os.UserConfigDir()/Soniae/config.json`.
- Chiavi nel keyring del sistema (`zalando/go-keyring`) con service `soniae` e account `provider:<id>`.
- Override per progetto opzionale in `project_settings`.

## Alternative considerate

- Configurazione dentro il `.soniae`: rischio di fuga di endpoint privati.
- Chiavi in file cifrato: duplica il keyring.

## Conseguenze

- Aprire un progetto su un'altra macchina richiede di riconfigurare i provider.
- Su Linux senza Secret Service serve un errore chiaro: non c'è fallback in chiaro.
- Implementato in M1 solo l'elenco dei progetti recenti (vedi sotto). Provider, matrice dei ruoli e keyring non esistono ancora: arrivano in M2. Oggi `ProviderService` è uno stub in memoria che non scrive nulla su disco né nel keyring.

## Stato di implementazione

`internal/appconfig` (`recents.go`) gestisce `recent.json` nella cartella `os.UserConfigDir()/Soniae`:

- elenco MRU dei progetti recenti, al massimo 10 voci (`MaxRecents`), con percorso assoluto, titolo e data di apertura (UTC);
- scrittura atomica (file temporaneo, `fsync`, rinomina);
- permessi `0700` sulla cartella e `0600` sul file;
- il file è `recent.json`, separato da `config.json` (previsto per provider e ruoli);
- un file mancante o corrotto dà un elenco vuoto: l'elenco è una comodità e non blocca l'app.

Lo usa `ProjectService` (`ListRecentProjects`, `RemoveRecentProject`, aggiornamento a ogni apertura e cambio titolo). Per questo l'ADR resta _Proposta_: la parte più importante (provider, ruoli, chiavi) non è ancora scritta.
