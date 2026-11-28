# ADR 0009 — Budget dei token

| Campo | Valore |
| --- | --- |
| Stato | Proposta |
| Data | 2026-11-28 |
| Requisiti interessati | FR-03.1 |
| Devia dalla specifica? | No |

## Contesto

Il budget di FR-03.1 richiede la finestra di contesto del modello, ma l'endpoint OpenAI `/models` non la espone.

## Decisione

- `RoleProfile.context_window`: letto in automatico da Ollama (`/api/show`) e LM Studio (`/api/v0/models`), altrimenti inserito dall'utente.
- Stimatore euristico per famiglia di modelli, con margine del 10%.
- `count_tokens` / `countTokens` solo sul payload finale.

## Alternative considerate

- Tokenizer locali per ogni famiglia: dipendenze pesanti, spesso con CGO.
- Chiamare `count_tokens` a ogni passo: lento e con costi di rete.

## Conseguenze

- Le stime sono approssimate: il margine evita gli overflow, a costo di usare meno contesto.
- Gli endpoint citati non sono stati verificati in M0: da controllare in M2.

## Verifica (M2)

Il driver OpenAI-compatible (`internal/llm/client_openai.go`, `Models`) legge la finestra di contesto così:

- **Ollama, verificato su un'istanza reale** (`POST /api/show`): la finestra è in `model_info.<architettura>.context_length`. Valori letti: `qwen3:0.6b` 40960, `phi4-mini` 131072, `gemma3:1b-it-qat` 32768. Alcuni modelli cloud esposti da Ollama restituiscono 0: in quel caso la finestra resta sconosciuta (`contextWindow` 0) e la inserisce l'utente. Il test facoltativo è `task test-ollama` (`internal/llm/ollama_integration_test.go`).
- **LM Studio** (`/api/v0/models`, campo `max_context_length`): implementato ma **non verificato**, perché il server non era disponibile.
- **OpenRouter e vLLM**: la finestra arriva da `/models` (`context_length` per OpenRouter, `max_model_len` per vLLM). Implementato ma **non verificato** su server reali; i test usano risposte simulate.

Restano per M3 e M7 lo stimatore euristico con il margine del 10% e `count_tokens` / `countTokens`. Lo stato resta _Proposta_.
