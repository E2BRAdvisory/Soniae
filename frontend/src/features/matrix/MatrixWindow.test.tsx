import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EVENTS } from "../../lib/events";
import { useMatrixStore } from "../../stores/matrixStore";
import {
  ProviderService,
  appError,
  emit,
  listenerCount,
  providerConfig,
  resetBackend,
  roleMatrix,
} from "../../test/backend";
import { MatrixWindow } from "./MatrixWindow";
import { validateBaseUrl } from "./providerModel";

const OLLAMA = providerConfig({ id: "p1", name: "Ollama locale" });
const SECRET = "sk-super-segreta-123";

beforeEach(() => {
  resetBackend();
  useMatrixStore.getState().reset();
  ProviderService.ListProviders.mockResolvedValue([OLLAMA]);
  ProviderService.SaveProvider.mockImplementation(async (p) => ({
    ...p,
    id: p.id || "new1",
    hasApiKey: false,
  }));
  ProviderService.DeleteProvider.mockResolvedValue(undefined);
  ProviderService.SetAPIKey.mockResolvedValue(undefined);
  ProviderService.SetRoleMatrix.mockImplementation(async (m) => m);
});

async function open() {
  render(<MatrixWindow />);
  await screen.findByRole("heading", { name: "Provider" });
}

async function selectProvider(name = "Ollama locale") {
  await userEvent.click(await screen.findByRole("button", { name: new RegExp(`^${name}`) }));
}

describe("validateBaseUrl", () => {
  it.each([
    ["http://localhost:11434/v1", null],
    ["https://api.openai.com/v1/", null],
    ["", /Inserisci/],
    ["localhost:11434", /assoluto/],
    ["ftp://host/v1", /http/],
    ["http://user:pw@host/v1", /credenziali/],
    ["http://@host/v1", /credenziali/],
    ["http://host/v1?key=1", /credenziali/],
    ["http://host/v1#frag", /credenziali/],
  ])("%s", (url, expected) => {
    const r = validateBaseUrl(url);
    if (expected === null) expect(r).toBeNull();
    else expect(r).toMatch(expected);
  });
});

describe("MatrixWindow: providers", () => {
  it("lists providers with kind, base URL and key status", async () => {
    ProviderService.ListProviders.mockResolvedValue([
      OLLAMA,
      providerConfig({
        id: "p2",
        name: "OpenAI",
        baseUrl: "https://api.openai.com/v1",
        hasApiKey: true,
      }),
    ]);
    await open();
    const list = screen.getByRole("list", { name: "Provider configurati" });
    expect(
      within(list).getByText(/OpenAI-compatible · http:\/\/localhost:11434\/v1/),
    ).toBeInTheDocument();
    expect(within(list).getByText("Nessuna chiave")).toBeInTheDocument();
    expect(within(list).getByText("Chiave impostata")).toBeInTheDocument();
  });

  it("creates a provider from a preset", async () => {
    ProviderService.ListProviders.mockResolvedValue([]);
    await open();
    expect(screen.getByText(/Nessun provider configurato/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    await userEvent.click(screen.getByRole("button", { name: "LM Studio" }));
    expect(screen.getByLabelText(/URL base/)).toHaveValue("http://localhost:1234/v1");
    expect(screen.getByLabelText(/Nome/)).toHaveValue("LM Studio");
    await userEvent.click(screen.getByRole("button", { name: "Crea provider" }));
    expect(ProviderService.SaveProvider).toHaveBeenCalledWith({
      id: "",
      name: "LM Studio",
      kind: "openai_compatible",
      baseUrl: "http://localhost:1234/v1",
      hasApiKey: false,
    });
  });

  it("keeps the «Provider salvato.» confirmation after creating (the form is remounted)", async () => {
    ProviderService.ListProviders.mockResolvedValueOnce([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    await userEvent.click(screen.getByRole("button", { name: "LM Studio" }));
    ProviderService.ListProviders.mockResolvedValue([
      providerConfig({ id: "new1", name: "LM Studio", baseUrl: "http://localhost:1234/v1" }),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Crea provider" }));
    // Now it is the form of the saved provider, and the confirmation is still there.
    expect(await screen.findByRole("button", { name: "Salva provider" })).toBeInTheDocument();
    expect(screen.getByText("Provider salvato.")).toBeInTheDocument();

    // Another selection starts clean.
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    expect(screen.queryByText("Provider salvato.")).not.toBeInTheDocument();
  });

  it("offers the four presets with their URLs", async () => {
    ProviderService.ListProviders.mockResolvedValue([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    const expected: Record<string, string> = {
      Ollama: "http://localhost:11434/v1",
      "LM Studio": "http://localhost:1234/v1",
      OpenAI: "https://api.openai.com/v1",
      OpenRouter: "https://openrouter.ai/api/v1",
    };
    for (const [label, url] of Object.entries(expected)) {
      await userEvent.click(screen.getByRole("button", { name: label }));
      expect(screen.getByLabelText(/URL base/)).toHaveValue(url);
    }
  });

  it("validates the URL in the UI and does not call the backend", async () => {
    ProviderService.ListProviders.mockResolvedValue([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    await userEvent.type(screen.getByLabelText(/Nome/), "X");
    await userEvent.type(screen.getByLabelText(/URL base/), "http://u:p@host/v1");
    await userEvent.click(screen.getByRole("button", { name: "Crea provider" }));
    expect(screen.getByText(/non può contenere credenziali/)).toBeInTheDocument();
    expect(ProviderService.SaveProvider).not.toHaveBeenCalled();
  });

  it("edits a provider and shows a backend error", async () => {
    await open();
    await selectProvider();
    const url = screen.getByLabelText(/URL base/);
    await userEvent.clear(url);
    await userEvent.type(url, "http://127.0.0.1:1234/v1");
    ProviderService.SaveProvider.mockRejectedValueOnce(appError("invalid_input"));
    await userEvent.click(screen.getByRole("button", { name: "Salva provider" }));
    expect(await screen.findByText("I dati inseriti non sono validi.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Salva provider" }));
    expect(await screen.findByText("Provider salvato.")).toBeInTheDocument();
    expect(ProviderService.SaveProvider).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "p1", baseUrl: "http://127.0.0.1:1234/v1" }),
    );
  });

  it("offers the Anthropic and Gemini presets with the right kind, endpoint and key hint", async () => {
    ProviderService.ListProviders.mockResolvedValue([]);
    await open();
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    expect(screen.queryByText(/richiede una chiave API/)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Anthropic" }));
    expect(screen.getByLabelText(/URL base/)).toHaveValue("https://api.anthropic.com");
    expect(screen.getByLabelText(/Nome/)).toHaveValue("Anthropic");
    expect(screen.getByRole("combobox", { name: "Tipo" })).toHaveTextContent("Anthropic");
    expect(screen.getByText(/richiede una chiave API/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Google Gemini" }));
    expect(screen.getByLabelText(/URL base/)).toHaveValue(
      "https://generativelanguage.googleapis.com/v1beta",
    );
    expect(screen.getByLabelText(/Nome/)).toHaveValue("Google Gemini");
    expect(screen.getByRole("combobox", { name: "Tipo" })).toHaveTextContent("Gemini");

    await userEvent.click(screen.getByRole("button", { name: "Crea provider" }));
    await waitFor(() =>
      expect(ProviderService.SaveProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "gemini",
          baseUrl: "https://generativelanguage.googleapis.com/v1beta",
        }),
      ),
    );

    // A local preset goes back to OpenAI-compatible and needs no key.
    await userEvent.click(screen.getByRole("button", { name: "Nuovo provider" }));
    await userEvent.click(screen.getByRole("button", { name: "Anthropic" }));
    await userEvent.click(screen.getByRole("button", { name: "Ollama" }));
    expect(screen.getByRole("combobox", { name: "Tipo" })).toHaveTextContent("OpenAI-compatible");
    expect(screen.queryByText(/richiede una chiave API/)).not.toBeInTheDocument();
  });

  it("deletes after a confirmation that names the roles left without provider", async () => {
    ProviderService.GetRoleMatrix.mockResolvedValue(
      roleMatrix({ writer: { ...roleMatrix().writer, providerId: "p1", model: "m" } }),
    );
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Elimina provider" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Writer\) resteranno senza provider/)).toBeInTheDocument();
    expect(ProviderService.DeleteProvider).not.toHaveBeenCalled();
    ProviderService.ListProviders.mockResolvedValue([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Elimina" }));
    await waitFor(() => expect(ProviderService.DeleteProvider).toHaveBeenCalledWith("p1"));
    expect(await screen.findByText(/Nessun provider configurato/)).toBeInTheDocument();
  });
});

describe("MatrixWindow: API key", () => {
  it("sends the key to the backend, empties the field and leaves no trace", async () => {
    await open();
    await selectProvider();
    const field = screen.getByLabelText("Chiave API", { selector: "input" });
    expect(field).toHaveAttribute("type", "password");
    await userEvent.type(field, SECRET);
    ProviderService.ListProviders.mockResolvedValue([{ ...OLLAMA, hasApiKey: true }]);
    await userEvent.click(screen.getByRole("button", { name: "Salva chiave" }));
    await waitFor(() => expect(ProviderService.SetAPIKey).toHaveBeenCalledWith("p1", SECRET));
    expect(
      await screen.findByText("Chiave salvata nel portachiavi del sistema."),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Chiave API", { selector: "input" })).toHaveValue("");
    expect(JSON.stringify(useMatrixStore.getState())).not.toContain(SECRET);
    expect(document.body.innerHTML).not.toContain(SECRET);
    expect(JSON.stringify({ ...localStorage })).not.toContain(SECRET);
    expect(await screen.findByText("Chiave impostata")).toBeInTheDocument();
  });

  it("removes the key with an empty string", async () => {
    ProviderService.ListProviders.mockResolvedValue([{ ...OLLAMA, hasApiKey: true }]);
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Rimuovi chiave" }));
    await waitFor(() => expect(ProviderService.SetAPIKey).toHaveBeenCalledWith("p1", ""));
  });

  it("shows keyring_unavailable with the contract message and keeps no secret in it", async () => {
    await open();
    await selectProvider();
    ProviderService.SetAPIKey.mockRejectedValueOnce(appError("keyring_unavailable"));
    await userEvent.type(screen.getByLabelText("Chiave API", { selector: "input" }), SECRET);
    await userEvent.click(screen.getByRole("button", { name: "Salva chiave" }));
    expect(
      await screen.findByText(/portachiavi del sistema non è disponibile/),
    ).toBeInTheDocument();
    expect(JSON.stringify(useMatrixStore.getState())).not.toContain(SECRET);
  });
});

describe("MatrixWindow: discovery and connection test", () => {
  it("discovers models with their context window (0 = unknown)", async () => {
    ProviderService.DiscoverModels.mockResolvedValue([
      { id: "qwen3:8b", contextWindow: 32768 },
      { id: "mystery", contextWindow: 0 },
    ]);
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Scopri modelli" }));
    const table = await screen.findByRole("table", { name: "Modelli scoperti" });
    expect(within(table).getByText("qwen3:8b")).toBeInTheDocument();
    expect(within(table).getByText("32.768")).toBeInTheDocument();
    expect(within(table).getByText("sconosciuta")).toBeInTheDocument();
  });

  it("shows a discovery error with the retry delay for rate_limited", async () => {
    ProviderService.DiscoverModels.mockRejectedValue(
      appError("rate_limited", "x", { retryAfterSeconds: 12 }),
    );
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Scopri modelli" }));
    expect(await screen.findByText(/Riprova tra 12 s/)).toBeInTheDocument();
  });

  it("tests the connection with the chosen model and shows the TTFT", async () => {
    ProviderService.DiscoverModels.mockResolvedValue([{ id: "m1", contextWindow: 4096 }]);
    ProviderService.TestConnection.mockResolvedValue({ ok: true, ttftMs: 321.4, error: "" });
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Scopri modelli" }));
    await screen.findByRole("table", { name: "Modelli scoperti" });
    await userEvent.click(screen.getByRole("combobox", { name: "Modello per la prova" }));
    await userEvent.click(screen.getByRole("option", { name: "m1" }));
    await userEvent.click(screen.getByRole("button", { name: "Prova connessione" }));
    expect(await screen.findByText(/primo token in 321 ms/)).toBeInTheDocument();
    expect(ProviderService.TestConnection).toHaveBeenCalledWith("p1", "m1");
  });

  it("tests with an empty model and reports a provider failure and a rejected call", async () => {
    ProviderService.TestConnection.mockResolvedValueOnce({
      ok: false,
      ttftMs: 0,
      error: "Il provider ha rifiutato la chiave API.",
    });
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Prova connessione" }));
    expect(await screen.findByText(/Il provider ha rifiutato la chiave API\./)).toBeInTheDocument();
    expect(ProviderService.TestConnection).toHaveBeenCalledWith("p1", "");

    ProviderService.TestConnection.mockRejectedValueOnce(appError("unsupported_kind"));
    await userEvent.click(screen.getByRole("button", { name: "Prova connessione" }));
    expect(await screen.findByText(/non è ancora supportato/)).toBeInTheDocument();
  });

  it("enables discovery and test for Anthropic and Gemini providers", async () => {
    ProviderService.ListProviders.mockResolvedValue([
      providerConfig({ id: "a1", name: "Claude", kind: "anthropic" as never }),
      providerConfig({ id: "g1", name: "Gemini cloud", kind: "gemini" as never }),
    ]);
    ProviderService.DiscoverModels.mockResolvedValue([{ id: "claude-x", contextWindow: 200000 }]);
    ProviderService.TestConnection.mockResolvedValue({ ok: true, ttftMs: 80, error: "" });
    await open();
    await selectProvider("Claude");
    expect(screen.getByRole("button", { name: "Scopri modelli" })).toBeEnabled();
    expect(screen.queryByText(/versione successiva/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Scopri modelli" }));
    expect(await screen.findByRole("table", { name: "Modelli scoperti" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Prova connessione" }));
    expect(await screen.findByText(/primo token in 80 ms/)).toBeInTheDocument();

    await selectProvider("Gemini cloud");
    expect(screen.getByRole("button", { name: "Prova connessione" })).toBeEnabled();
  });

  it("keeps the last connection test in the store across selections", async () => {
    ProviderService.ListProviders.mockResolvedValue([
      OLLAMA,
      providerConfig({ id: "p2", name: "Altro" }),
    ]);
    ProviderService.TestConnection.mockResolvedValue({ ok: true, ttftMs: 55, error: "" });
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Prova connessione" }));
    expect(await screen.findByText(/primo token in 55 ms/)).toBeInTheDocument();
    expect(useMatrixStore.getState().lastTests["p1"]?.test.ttftMs).toBe(55);
    await selectProvider("Altro");
    expect(screen.queryByText(/primo token in 55 ms/)).not.toBeInTheDocument();
    await selectProvider();
    expect(screen.getByText(/primo token in 55 ms/)).toBeInTheDocument();
  });
});

describe("MatrixWindow: role matrix", () => {
  const group = (name: string) => screen.getByRole("group", { name });

  it("shows the defaults, the effort options and the hint", async () => {
    await open();
    expect(within(group("Writer")).getByLabelText("Temperature")).toHaveValue("0,75");
    expect(within(group("Reviewer")).getByLabelText("Temperature")).toHaveValue("0,15");
    expect(within(group("Summarizer")).getByLabelText("Finestra di contesto")).toHaveValue("8192");
    expect(
      screen.getByText("Valuta la bozza e produce il rapporto di revisione."),
    ).toBeInTheDocument();
    await userEvent.click(
      within(group("Writer")).getByRole("combobox", { name: "Sforzo di ragionamento" }),
    );
    const options = screen.getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual([
      "Predefinito del provider",
      "none",
      "minimal",
      "low",
      "medium",
      "high",
    ]);
    expect(screen.getAllByText(/conviene none/).length).toBeGreaterThan(0);
  });

  it("prefills the context window from the discovered model and saves the matrix", async () => {
    ProviderService.DiscoverModels.mockResolvedValue([{ id: "qwen3:8b", contextWindow: 32768 }]);
    await open();
    await selectProvider();
    await userEvent.click(screen.getByRole("button", { name: "Scopri modelli" }));
    await screen.findByRole("table", { name: "Modelli scoperti" });

    const writer = group("Writer");
    await userEvent.click(within(writer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Ollama locale" }));
    await userEvent.click(within(writer).getByRole("combobox", { name: "Modello" }));
    await userEvent.click(screen.getByRole("option", { name: "qwen3:8b" }));
    expect(within(writer).getByLabelText("Finestra di contesto")).toHaveValue("32768");

    const ctx = within(writer).getByLabelText("Finestra di contesto");
    await userEvent.clear(ctx);
    await userEvent.type(ctx, "16000");
    await userEvent.clear(within(writer).getByLabelText("Temperature"));
    await userEvent.type(within(writer).getByLabelText("Temperature"), "0,9");
    await userEvent.type(within(writer).getByLabelText("Top-p"), "0.95");
    await userEvent.click(within(writer).getByRole("combobox", { name: "Sforzo di ragionamento" }));
    await userEvent.click(screen.getByRole("option", { name: "none" }));
    await userEvent.type(
      within(writer).getByLabelText("System prompt personalizzato"),
      "Stile asciutto",
    );

    await userEvent.click(screen.getByRole("button", { name: "Salva matrice" }));
    await waitFor(() => expect(ProviderService.SetRoleMatrix).toHaveBeenCalledTimes(1));
    const sent = ProviderService.SetRoleMatrix.mock.calls[0]![0];
    expect(sent.writer).toEqual({
      role: "writer",
      providerId: "p1",
      model: "qwen3:8b",
      temperature: 0.9,
      topP: 0.95,
      maxOutputTokens: 4096,
      systemPrompt: "Stile asciutto",
      reasoningBudget: 0,
      reasoningEffort: "none",
      contextWindow: 16000,
    });
    expect(sent.reviewer.temperature).toBe(0.15);
    expect(await screen.findByText("Matrice salvata.")).toBeInTheDocument();
  });

  it("accepts a free-text model name", async () => {
    await open();
    const reviewer = group("Reviewer");
    await userEvent.click(within(reviewer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Ollama locale" }));
    await userEvent.type(within(reviewer).getByRole("combobox", { name: "Modello" }), "llama3.1");
    await userEvent.click(screen.getByRole("button", { name: "Salva matrice" }));
    await waitFor(() => expect(ProviderService.SetRoleMatrix).toHaveBeenCalled());
    expect(ProviderService.SetRoleMatrix.mock.calls[0]![0].reviewer).toMatchObject({
      providerId: "p1",
      model: "llama3.1",
    });
  });

  it("validates per field like the backend and does not save", async () => {
    await open();
    const writer = group("Writer");
    await userEvent.click(within(writer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Ollama locale" }));
    const temp = within(writer).getByLabelText("Temperature");
    await userEvent.clear(temp);
    await userEvent.type(temp, "3");
    const max = within(writer).getByLabelText("Token massimi di output");
    await userEvent.clear(max);
    await userEvent.type(max, "0");
    await userEvent.type(within(writer).getByLabelText("Top-p"), "1,5");
    await userEvent.click(screen.getByRole("button", { name: "Salva matrice" }));
    expect(within(writer).getByText("Scegli o scrivi il modello.")).toBeInTheDocument();
    expect(within(writer).getByText("Un numero da 0 a 2.")).toBeInTheDocument();
    expect(within(writer).getByText("Un intero maggiore di 0.")).toBeInTheDocument();
    expect(within(writer).getByText("Un numero da 0 a 1, oppure vuoto.")).toBeInTheDocument();
    expect(screen.getByText("Correggi i campi evidenziati prima di salvare.")).toBeInTheDocument();
    expect(ProviderService.SetRoleMatrix).not.toHaveBeenCalled();
  });

  it("shows a backend rejection of the matrix", async () => {
    await open();
    const writer = group("Writer");
    await userEvent.type(within(writer).getByLabelText("System prompt personalizzato"), "x");
    ProviderService.SetRoleMatrix.mockRejectedValueOnce(appError("invalid_input"));
    await userEvent.click(screen.getByRole("button", { name: "Salva matrice" }));
    expect(await screen.findByText("I dati inseriti non sono validi.")).toBeInTheDocument();
  });
});

describe("MatrixWindow: sync, warnings and listeners", () => {
  it("reloads providers and matrix on soniae:config:changed, keeping unsaved edits", async () => {
    await open();
    const writer = screen.getByRole("group", { name: "Writer" });
    await userEvent.type(
      within(writer).getByLabelText("System prompt personalizzato"),
      "bozza mia",
    );

    ProviderService.ListProviders.mockResolvedValue([
      OLLAMA,
      providerConfig({ id: "p2", name: "Altra finestra" }),
    ]);
    ProviderService.GetRoleMatrix.mockResolvedValue(
      roleMatrix({ reviewer: { ...roleMatrix().reviewer, temperature: 0.4 } }),
    );
    act(() => emit(EVENTS.configChanged, {}));
    expect(await screen.findByRole("button", { name: /^Altra finestra/ })).toBeInTheDocument();
    // Reviewer untouched but writer dirty: the form is flagged, the edit survives.
    expect(await screen.findByText(/modificata in un'altra finestra/)).toBeInTheDocument();
    expect(within(writer).getByLabelText("System prompt personalizzato")).toHaveValue("bozza mia");
    await userEvent.click(screen.getByRole("button", { name: "Ricarica" }));
    expect(
      within(screen.getByRole("group", { name: "Reviewer" })).getByLabelText("Temperature"),
    ).toHaveValue("0,4");
    expect(within(writer).getByLabelText("System prompt personalizzato")).toHaveValue("");
  });

  it("an untouched matrix follows the other window silently", async () => {
    await open();
    ProviderService.GetRoleMatrix.mockResolvedValue(
      roleMatrix({ reviewer: { ...roleMatrix().reviewer, temperature: 0.4 } }),
    );
    act(() => emit(EVENTS.configChanged, {}));
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Reviewer" })).getByLabelText("Temperature"),
      ).toHaveValue("0,4"),
    );
    expect(screen.queryByText(/modificata in un'altra finestra/)).not.toBeInTheDocument();
  });

  it("keeps the latest load when answers arrive out of order", async () => {
    await open();
    let resolveSlow!: (v: unknown) => void;
    ProviderService.ListProviders.mockReturnValueOnce(new Promise((r) => (resolveSlow = r)));
    ProviderService.ListProviders.mockResolvedValueOnce([
      providerConfig({ id: "n", name: "Nuovo" }),
    ]);
    act(() => emit(EVENTS.configChanged, {}));
    act(() => emit(EVENTS.configChanged, {}));
    expect(await screen.findByRole("button", { name: /^Nuovo/ })).toBeInTheDocument();
    await act(async () => resolveSlow([providerConfig({ id: "old", name: "Vecchio" })]));
    expect(screen.queryByRole("button", { name: /^Vecchio/ })).not.toBeInTheDocument();
  });

  it("shows the config warnings as a dismissible banner", async () => {
    ProviderService.GetConfigWarnings.mockResolvedValue([
      "Il file di configurazione era danneggiato ed è stato reimpostato (config.json.bad-1).",
    ]);
    await open();
    expect(await screen.findByText(/era danneggiato ed è stato reimpostato/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/era danneggiato/)).not.toBeInTheDocument();
  });

  it("shows a load error with retry", async () => {
    ProviderService.ListProviders.mockRejectedValueOnce(appError("internal"));
    render(<MatrixWindow />);
    expect(await screen.findByText(/Errore interno/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByRole("heading", { name: "Provider" })).toBeInTheDocument();
  });

  it("listens only to config changes: no menu, no flush; and releases it on unmount", async () => {
    const { unmount } = render(<MatrixWindow />);
    await screen.findByRole("heading", { name: "Provider" });
    expect(listenerCount(EVENTS.configChanged)).toBe(1);
    expect(listenerCount(EVENTS.menu)).toBe(0);
    expect(listenerCount(EVENTS.appFlush)).toBe(0);
    // Besides config: live usage and the project change that reloads it.
    expect(listenerCount(EVENTS.usage)).toBe(1);
    expect(listenerCount(EVENTS.projectChanged)).toBe(1);
    unmount();
    expect(listenerCount(EVENTS.configChanged)).toBe(0);
    expect(listenerCount(EVENTS.usage)).toBe(0);
    expect(listenerCount(EVENTS.projectChanged)).toBe(0);
  });
});
