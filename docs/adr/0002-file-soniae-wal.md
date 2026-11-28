# ADR 0002 — File `.soniae`, WAL e istanza singola

| Campo | Valore |
| --- | --- |
| Stato | Accettata (verificata dagli spike M0) |
| Data | 2026-11-28 |
| Requisiti interessati | FR-01.1, TR-03, NFR (resilienza) |
| Devia dalla specifica? | Sì: TR-03 (WAL) e FR-01.1 (file unico) vanno conciliati |

## Contesto

La modalità WAL crea i file `-wal` e `-shm` accanto al progetto, in conflitto con la portabilità del file unico di FR-01.1. Serve anche impedire che due processi scrivano lo stesso progetto.

## Decisione

- Ogni connessione imposta `PRAGMA locking_mode=EXCLUSIVE` **prima** di `PRAGMA journal_mode=WAL`. Così non nasce il file `-shm` e il lock tra processi è quello nativo di SQLite.
- Il lock esclusivo è della connessione: serve `db.SetMaxOpenConns(1)`.
- Checkpoint dopo ogni revisione e `PRAGMA wal_checkpoint(TRUNCATE)` alla chiusura (la parte del checkpoint dopo ogni revisione è una proposta, non ancora implementata).
- App a istanza singola con `SingleInstance` di Wails; un progetto aperto per istanza.
- «Salva copia» usa `VACUUM INTO`.

## Alternative considerate

- Lock file fatto in casa: fragile e ridondante.
- WAL standard con `-shm`: la copia del solo `.soniae` rischia di perdere dati.
- `journal_mode=DELETE`: portabile ma più lento nelle scritture frequenti dell'autosave.

## Conseguenze

- Un solo processo alla volta apre il file, anche per strumenti esterni (per esempio un client SQLite) mentre l'app è aperta.
- Dopo la chiusura pulita restano solo i dati nel `.soniae`.
- Un arresto anomalo può lasciare un file `-wal`, recuperato alla riapertura.

## Verifica (spike M0)

Test `TestSpikeExclusiveWAL` in `internal/store/spike_test.go`, verde con `-race`, con `modernc.org/sqlite` v1.63.0:

- con `locking_mode=EXCLUSIVE` impostato prima, `journal_mode` restituisce `wal` e il file `-shm` non viene creato;
- una seconda connessione indipendente sullo stesso file fallisce con errore «locked/busy»;
- `VACUUM INTO` produce una copia consistente, riapribile;
- dopo `wal_checkpoint(TRUNCATE)` e `Close` non restano né `-wal` né `-shm`.

`SingleInstance` è configurato in `main.go` (`UniqueID` `com.efremropelato.soniae`): la seconda istanza porta in primo piano la finestra principale. Il comportamento è configurato, ma in M0 non è stato coperto da un test automatico.
