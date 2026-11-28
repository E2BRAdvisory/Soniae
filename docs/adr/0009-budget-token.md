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
