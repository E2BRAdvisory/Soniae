# ADR 0006 — Configurazione applicativa e segreti

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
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
- Non ancora implementato.
