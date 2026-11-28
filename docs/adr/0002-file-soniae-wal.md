# ADR 0002 — File `.soniae`, WAL e istanza singola

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
| Data | 2026-11-28 |
| Requisiti interessati | FR-01.1, TR-03, NFR (resilienza) |
| Devia dalla specifica? | Sì: TR-03 (WAL) e FR-01.1 (file unico) vanno conciliati |

## Contesto

La modalità WAL crea i file `-wal` e `-shm` accanto al progetto, in conflitto con la portabilità del file unico di FR-01.1. Serve anche impedire che due processi scrivano lo stesso progetto.

## Decisione

- Ogni connessione imposta `PRAGMA locking_mode=EXCLUSIVE` **prima** di `PRAGMA journal_mode=WAL`. Così non nasce il file `-shm` e il lock tra processi è quello nativo di SQLite.
- Il lock esclusivo è della connessione: serve `db.SetMaxOpenConns(1)`.
- I pragma e il lock sono applicati da un hook su **ogni** connessione del driver privato `soniae-sqlite` (`connectionHook` in `internal/store/store.go`): `locking_mode=EXCLUSIVE`, `foreign_keys=ON`, `busy_timeout=0`, poi `BEGIN IMMEDIATE`/`COMMIT` per prendere subito il lock. Una connessione che non ottiene il lock non si apre.
- Le query girano su un contesto staccato dalla cancellazione (`context.WithoutCancel`) una volta avviate; un contesto già annullato fallisce subito, senza toccare la connessione.
- Il file porta `application_id` `SONI` (0x534F4E49), con cui `Open` riconosce un progetto Soniae, e `user_version` come versione dello schema (migrazioni in `internal/store/migrate.go`).
- `PRAGMA wal_checkpoint(TRUNCATE)` alla chiusura (`Store.Close`). Il checkpoint dopo ogni revisione era una proposta e **non è implementato**: oggi non esiste.
- App a istanza singola con `SingleInstance` di Wails; un progetto aperto per istanza.
- «Salva copia» usa `VACUUM INTO`.

## Alternative considerate

- Lock file fatto in casa: fragile e ridondante.
- WAL standard con `-shm`: la copia del solo `.soniae` rischia di perdere dati.
- `journal_mode=DELETE`: portabile ma più lento nelle scritture frequenti dell'autosave.

## Conseguenze

- Il motivo dell'hook: nella review di M1 è emerso un rilievo alto. Con `modernc.org/sqlite` una query interrotta dalla cancellazione del contesto fa restituire `driver.ErrBadConn` e `database/sql` scarta la connessione; la nuova nasceva senza `foreign_keys` e senza lock. Con l'hook ogni connessione nasce configurata, e con il contesto staccato una scrittura avviata non viene più abbandonata a metà.
- Un solo processo alla volta apre il file, anche per strumenti esterni (per esempio un client SQLite) mentre l'app è aperta.
- Dopo la chiusura pulita restano solo i dati nel `.soniae`.
- Un arresto anomalo può lasciare un file `-wal`, recuperato alla riapertura.

## Implementazione (M1)

Implementata in `internal/store/store.go` (`connectionHook`, `connect`, `Close`, `SaveCopy`). `ProjectService.ServiceShutdown` chiude il progetto all'uscita. I test sono in `internal/store/store_test.go`, in particolare `TestCancelledContextKeepsConnectionSetup` e `TestEveryPoolConnectionIsConfigured`.

## Verifica (spike M0)

Test `TestSpikeExclusiveWAL` in `internal/store/spike_test.go`, verde con `-race`, con `modernc.org/sqlite` v1.63.0:

- con `locking_mode=EXCLUSIVE` impostato prima, `journal_mode` restituisce `wal` e il file `-shm` non viene creato;
- una seconda connessione indipendente sullo stesso file fallisce con errore «locked/busy»;
- `VACUUM INTO` produce una copia consistente, riapribile;
- dopo `wal_checkpoint(TRUNCATE)` e `Close` non restano né `-wal` né `-shm`.

`SingleInstance` è configurato in `main.go` (`UniqueID` `com.efremropelato.soniae`): la seconda istanza porta in primo piano la finestra principale. Il comportamento è configurato, ma in M0 non è stato coperto da un test automatico.
