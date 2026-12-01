# ADR 0006 — Configurazione applicativa e segreti

| Campo | Valore |
| --- | --- |
| Stato | Accettata |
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
- Su Linux senza Secret Service il keyring non è disponibile e non c'è fallback in chiaro: l'errore è esplicito (vedi sotto).
- L'override per progetto in `project_settings.role_overrides_json` **non è implementato**: la colonna esiste nello schema (`internal/store/migrations/0001_init.sql`) ma nessun codice la legge o la scrive. Oggi la matrice dei ruoli è solo a livello di app.

## Stato di implementazione (M1 e M2)

Tutto vive nella cartella `os.UserConfigDir()/Soniae` (`appconfig.DefaultDir`), con permessi `0700` sulla cartella e `0600` sui file.

### `config.json`

Pacchetto `internal/appconfig` (`config.go`).

- Campi: `version` (oggi `1`, `ConfigVersion`), `providers` (per ciascuno `id`, `name`, `kind`, `baseUrl`), `roleMatrix` (profilo di Writer, Reviewer e Summarizer, compreso `reasoningEffort`: vedi [ADR 0012](0012-reasoning-e-adattamento-parametri.md)) e, dal M8, `ui` (preferenze dell'interfaccia, vedi sotto). La chiave API non è mai nel file.
- Validazione, in lettura e in scrittura: ID univoci e non vuoti, `kind` noto, `baseUrl` assoluto `http` o `https`, ogni ruolo assegnato a un provider esistente (o a nessuno). `ProviderService.SaveProvider` rifiuta inoltre URL con credenziali, query o frammento e toglie la barra finale.
- Scrittura atomica: file temporaneo, `fsync`, rinomina.
- Un file mancante dà la configurazione vuota di default.
- Un file illeggibile, non valido o di una versione sconosciuta viene **reimpostato**: il file è rinominato in `config.json.bad-<timestamp>` (UTC), l'app parte con i default e `Load` restituisce `ErrConfigReset`. `main.go` non si ferma per questo errore: lo passa a `ProviderService` (`WithConfigError`).
- `ProviderService.GetConfigWarnings` restituisce all'interfaccia un avviso in italiano con il nome del file di backup. È l'unico avviso previsto oggi.

#### Preferenze dell'interfaccia (campo `ui`, M8)

Tipo `appconfig.UIPrefs` (`internal/appconfig/uiprefs.go`), condiviso da tutte le finestre. Non richiede un nuovo `version`: un file scritto prima del M8 non ha il campo e valgono i default.

| Campo | Valori | Default |
| --- | --- | --- |
| `theme` | `system`, `light`, `dark` | `system` |
| `editorFontSize` | 14–24 px | 17 |
| `editorWidth` | 600–1000 px (larghezza della colonna) | 760 |
| `typewriter` | booleano: la riga del cursore resta circa a metà altezza | `false` |

- `AppService.GetUIPrefs` restituisce i valori correnti. `AppService.SetUIPrefs` li valida (fuori limiti o tema sconosciuto: `invalid_input`), li salva con la scrittura atomica di `config.json` ed emette `soniae:ui:prefs` ([ADR 0013](0013-eventi-applicativi-menu-chiusura.md)).
- In lettura un valore non valido (per esempio un `config.json` modificato a mano) è sostituito dal suo default campo per campo: un errore nelle preferenze non fa perdere i provider scritti accanto, e il file non viene reimpostato.
- Il tema scelto decide anche il colore di sfondo iniziale della finestra principale (`services.ResolveDark`).

### `recent.json`

Pacchetto `internal/appconfig` (`recents.go`), separato da `config.json`.

- Elenco MRU dei progetti recenti, al massimo 10 voci (`MaxRecents`), con percorso assoluto, titolo e data di apertura (UTC).
- Scrittura atomica, stessi permessi.
- Un file mancante o corrotto dà un elenco vuoto: l'elenco è una comodità e non blocca l'app.
- Lo usa `ProjectService` (`ListRecentProjects`, `RemoveRecentProject`, aggiornamento a ogni apertura e cambio titolo).

### Keyring

Pacchetto `internal/keyring`, sopra `zalando/go-keyring`.

- Service `soniae`, account `provider:<id>`. Interfaccia `Secrets` con `Get`, `Set` (spazi esterni tolti, chiave vuota rifiutata) e `Delete` (cancellare una chiave assente non è un errore). `Memory` è l'implementazione in memoria per i test.
- Errori: `ErrNotFound` (nessuna chiave), `ErrInvalid` (ID o chiave vuoti) e `ErrUnavailable` quando il keyring di sistema non si può usare. Il testo originale è conservato con la chiave oscurata. **Non c'è fallback in chiaro**: se il keyring non c'è, la chiave non si salva.
- `SetAPIKey` con keyring non disponibile risponde `keyring_unavailable`. `DeleteProvider` invece riesce comunque: la rimozione dal file è già avvenuta e la chiave rimasta è solo segnalata nel log.
- I provider che non richiedono chiave (Ollama, LM Studio, llama.cpp in locale) funzionano anche col keyring non disponibile: per il registro dei driver una chiave non leggibile vale «nessuna chiave» (`registryKeys` in `provider_service.go`).
- Se però l'endpoint risponde con un errore di autenticazione mentre il keyring è giù, la richiesta è partita senza chiave per colpa del keyring: l'errore diventa `keyring_unavailable` invece di `auth`, e in `TestConnection` il messaggio spiega che il portachiavi non è disponibile.
- `ListProviders` e `SaveProvider` calcolano `hasApiKey` leggendo il keyring; un guasto del keyring vale «nessuna chiave» e non fa fallire l'elenco.
