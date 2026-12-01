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
import { useUsageStore } from "../../stores/usageStore";
import {
  ProviderService,
  StudioService,
  appError,
  emit,
  providerConfig,
  providerStatus,
  resetBackend,
  reviewReport,
  roleMatrix,
  usageEntry,
  usageTotals,
} from "../../test/backend";
import { MatrixWindow } from "./MatrixWindow";

const OLLAMA = providerConfig({ id: "p1", name: "Ollama locale" });
const CLOUD = providerConfig({ id: "p2", name: "Cloud", kind: "anthropic" as never });

const usageEvent = (over: Record<string, unknown> = {}) => ({
  jobId: "j9",
  sceneId: "s1",
  role: "writer",
  providerId: "p1",
  model: "modello-a",
  tokensIn: 1000,
  tokensOut: 500,
  tokensCached: 0,
  tokensCacheWrite: 0,
  ttftMs: 0,
  durationMs: 0,
  at: "2026-12-01T10:00:00Z",
  ...over,
});

beforeEach(() => {
  resetBackend();
  useMatrixStore.getState().reset();
  useUsageStore.getState().reset();
  ProviderService.ListProviders.mockResolvedValue([OLLAMA, CLOUD]);
});

async function open() {
  const view = render(<MatrixWindow />);
  await screen.findByRole("heading", { name: "Provider" });
  return view;
}

describe("Model Matrix: provider status", () => {
  it("verifies every provider when the window opens and shows dot and latency", async () => {
    ProviderService.CheckProviders.mockResolvedValue([
      providerStatus({ providerId: "p1", latencyMs: 42 }),
      providerStatus({ providerId: "p2", ok: false, latencyMs: 0, errorCode: "auth", error: "x" }),
    ]);
    await open();
    expect(ProviderService.CheckProviders).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole("img", { name: "Stato: Raggiungibile, 42 ms" }),
    ).toBeInTheDocument();
    expect(screen.getByText("42 ms")).toBeInTheDocument();
    expect(
      screen.getByRole("img", {
        name: /^Stato: Non raggiungibile: Il provider ha rifiutato la chiave API/,
      }),
    ).toBeInTheDocument();
  });

  it("shows grey «Non verificato» before the answer and re-verifies on demand", async () => {
    ProviderService.CheckProviders.mockResolvedValueOnce([]);
    await open();
    await waitFor(() => expect(useMatrixStore.getState().checking).toBe(false));
    expect(screen.getAllByRole("img", { name: "Stato: Non verificato" })).toHaveLength(2);

    ProviderService.CheckProviders.mockResolvedValueOnce([
      providerStatus({ providerId: "p1", latencyMs: 12.4 }),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Verifica tutti" }));
    expect(
      await screen.findByRole("img", { name: "Stato: Raggiungibile, 12 ms" }),
    ).toBeInTheDocument();
    expect(ProviderService.CheckProviders).toHaveBeenCalledTimes(2);
  });

  it("shows a failure of the whole check and drops the status of a changed provider", async () => {
    ProviderService.CheckProviders.mockRejectedValueOnce(appError("no_project_open", "x"));
    ProviderService.CheckProviders.mockRejectedValueOnce(appError("internal"));
    await open();
    await waitFor(() => expect(useMatrixStore.getState().checking).toBe(false));
    await userEvent.click(screen.getByRole("button", { name: "Verifica tutti" }));
    expect(await screen.findByText(/Errore interno/)).toBeInTheDocument();

    ProviderService.CheckProviders.mockResolvedValueOnce([providerStatus({ providerId: "p1" })]);
    await userEvent.click(screen.getByRole("button", { name: "Verifica tutti" }));
    await screen.findByRole("img", { name: "Stato: Raggiungibile, 42 ms" });
    ProviderService.ListProviders.mockResolvedValue([
      { ...OLLAMA, baseUrl: "http://localhost:9999/v1" },
      CLOUD,
    ]);
    act(() => emit(EVENTS.configChanged, {}));
    await waitFor(() =>
      expect(
        screen.queryByRole("img", { name: "Stato: Raggiungibile, 42 ms" }),
      ).not.toBeInTheDocument(),
    );
  });
});

describe("Model Matrix: token usage", () => {
  it("shows totals per role, per model and the latest calls in it-IT", async () => {
    StudioService.UsageSummary.mockResolvedValue([
      usageTotals({
        calls: 2,
        tokensIn: 12345,
        tokensOut: 16789,
        tokensCached: 1000,
        avgTtftMs: 250,
      }),
      usageTotals({ role: "reviewer" as never, model: "modello-b", calls: 1, tokensIn: 50 }),
    ]);
    StudioService.RecentUsage.mockResolvedValue([
      usageEntry({ id: "u1", tokensIn: 2000, tokensOut: 30, tokensCached: 500 }),
    ]);
    await open();
    const byRole = await screen.findByRole("table", { name: "Consumo per ruolo" });
    const writer = within(byRole).getByRole("row", { name: /^Writer/ });
    expect(within(writer).getByText("12.345")).toBeInTheDocument();
    expect(within(writer).getByText("16.789")).toBeInTheDocument();
    expect(within(writer).getByText("250 ms")).toBeInTheDocument();
    expect(within(byRole).getByRole("row", { name: /^Summarizer/ })).toHaveTextContent("0");
    const byModel = screen.getByRole("table", { name: "Consumo per modello" });
    expect(within(byModel).getByText("modello-b")).toBeInTheDocument();
    expect(within(byModel).getAllByText("Ollama locale")).toHaveLength(2);
    const recent = screen.getByRole("list", { name: "Ultimi consumi" });
    expect(within(recent).getByText(/2000 in \/ 30 out \/ 500 cache/)).toBeInTheDocument();
    expect(StudioService.RecentUsage).toHaveBeenCalledWith(20);
    // Default period: since the window opened (an ISO instant, not empty).
    expect(StudioService.UsageSummary.mock.calls[0]![0]).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("adds soniae:usage events live without reloading, and keeps the latest 20 calls", async () => {
    StudioService.UsageSummary.mockResolvedValue([
      usageTotals({ calls: 1, tokensIn: 100, tokensOut: 50 }),
    ]);
    StudioService.RecentUsage.mockResolvedValue(
      Array.from({ length: 20 }, (_, i) => usageEntry({ id: `u${i}`, model: `vecchio-${i}` })),
    );
    await open();
    await screen.findByRole("table", { name: "Consumo per ruolo" });
    act(() =>
      emit(
        EVENTS.usage,
        usageEvent({ tokensIn: 1000, tokensOut: 500, ttftMs: 300, durationMs: 900 }),
      ),
    );
    const writer = within(screen.getByRole("table", { name: "Consumo per ruolo" })).getByRole(
      "row",
      { name: /^Writer/ },
    );
    expect(within(writer).getByText("1100")).toBeInTheDocument();
    expect(within(writer).getByText("550")).toBeInTheDocument();
    expect(within(writer).getByText("300 ms")).toBeInTheDocument();
    expect(within(writer).getByText("2")).toBeInTheDocument();
    const recent = screen.getByRole("list", { name: "Ultimi consumi" });
    expect(within(recent).getAllByRole("listitem")).toHaveLength(20);
    expect(within(recent).queryByText(/vecchio-19/)).not.toBeInTheDocument();
    expect(StudioService.UsageSummary).toHaveBeenCalledTimes(1);

    // A new role and model gets its own row.
    act(() =>
      emit(EVENTS.usage, usageEvent({ role: "summarizer", model: "modello-s", tokensIn: 7 })),
    );
    const byModel = screen.getByRole("table", { name: "Consumo per modello" });
    expect(within(byModel).getByText("modello-s")).toBeInTheDocument();
  });

  it("reloads on period change and when the project changes", async () => {
    await open();
    await screen.findByRole("table", { name: "Consumo per ruolo" });
    await userEvent.click(screen.getByRole("button", { name: "Tutto" }));
    await waitFor(() => expect(StudioService.UsageSummary).toHaveBeenLastCalledWith(""));
    await userEvent.click(screen.getByRole("button", { name: "Ultime 24 ore" }));
    await waitFor(() => expect(StudioService.UsageSummary).toHaveBeenCalledTimes(3));
    const since = StudioService.UsageSummary.mock.calls[2]![0] as string;
    expect(Date.now() - new Date(since).getTime()).toBeGreaterThan(23 * 3600 * 1000);
    expect(Date.now() - new Date(since).getTime()).toBeLessThan(25 * 3600 * 1000);

    StudioService.UsageSummary.mockResolvedValue([usageTotals({ calls: 5, tokensIn: 14242 })]);
    act(() => emit(EVENTS.projectChanged, { open: true, path: "/x.soniae", title: "X" }));
    expect((await screen.findAllByText("14.242")).length).toBeGreaterThan(0);
  });

  it("asks to open a project on no_project_open, then loads when one opens", async () => {
    StudioService.UsageSummary.mockRejectedValue(appError("no_project_open"));
    StudioService.RecentUsage.mockRejectedValue(appError("no_project_open"));
    await open();
    expect(await screen.findByText("Apri un progetto per vedere i consumi.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    // Events with no project loaded are ignored.
    act(() => emit(EVENTS.usage, usageEvent()));
    expect(screen.queryByRole("table", { name: "Consumo per ruolo" })).not.toBeInTheDocument();

    StudioService.UsageSummary.mockResolvedValue([usageTotals({ tokensIn: 17777 })]);
    StudioService.RecentUsage.mockResolvedValue([]);
    act(() => emit(EVENTS.projectChanged, { open: true, path: "/x.soniae", title: "X" }));
    expect((await screen.findAllByText("17.777")).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Apri un progetto/)).not.toBeInTheDocument();
  });

  it("shows other errors with a retry", async () => {
    StudioService.UsageSummary.mockRejectedValueOnce(appError("internal"));
    await open();
    expect(await screen.findByText(/Errore interno/)).toBeInTheDocument();
    const alert = screen
      .getAllByRole("alert")
      .find((a) => /Errore interno/.test(a.textContent ?? ""))!;
    await userEvent.click(within(alert).getByRole("button", { name: "Riprova" }));
    expect(await screen.findByRole("table", { name: "Consumo per ruolo" })).toBeInTheDocument();
  });

  it("does not double count an event that arrives while a reload is in flight", async () => {
    await open();
    await screen.findByRole("table", { name: "Consumo per ruolo" });
    let resolve!: (v: unknown) => void;
    StudioService.UsageSummary.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    act(() => emit(EVENTS.projectChanged, { open: true, path: "/x", title: "X" }));
    act(() => emit(EVENTS.usage, usageEvent({ tokensIn: 15000 })));
    // The first answer already includes the call; the repeated load returns the same.
    StudioService.UsageSummary.mockResolvedValue([usageTotals({ tokensIn: 15000, calls: 1 })]);
    await act(async () => resolve([usageTotals({ tokensIn: 15000, calls: 1 })]));
    expect((await screen.findAllByText("15.000")).length).toBeGreaterThan(0);
    await waitFor(() => expect(useUsageStore.getState().status).toBe("ready"));
    expect(useUsageStore.getState().totals[0]!.tokensIn).toBe(15000);
  });
});

describe("Model Matrix: role hints per provider kind", () => {
  const group = (name: string) => screen.getByRole("group", { name });

  it("explains Extended Thinking for Anthropic and the Thinking Budget for Gemini", async () => {
    ProviderService.ListProviders.mockResolvedValue([
      CLOUD,
      providerConfig({ id: "g1", name: "Gem", kind: "gemini" as never }),
      OLLAMA,
    ]);
    await open();
    const writer = group("Writer");
    await userEvent.click(within(writer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Cloud" }));
    expect(
      within(writer).getByText(/attiva l'Extended Thinking e disattiva temperature/),
    ).toBeInTheDocument();
    const budget = within(writer).getByLabelText("Budget di ragionamento");
    await userEvent.clear(budget);
    await userEvent.type(budget, "2048");
    expect(
      within(writer).getByText(/Extended Thinking attivo: temperature e top-p non vengono inviate/),
    ).toBeInTheDocument();

    await userEvent.click(within(writer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Gem" }));
    expect(within(writer).getByText(/Thinking Budget \(token\)/)).toBeInTheDocument();
    expect(
      within(writer).getByText(/«none» il Thinking Budget di Gemini viene impostato a 0/),
    ).toBeInTheDocument();

    await userEvent.click(within(writer).getByRole("combobox", { name: "Provider" }));
    await userEvent.click(screen.getByRole("option", { name: "Ollama locale" }));
    expect(within(writer).getByText(/Per i modelli locali con thinking/)).toBeInTheDocument();
  });
});

describe("Model Matrix: critique prompt test", () => {
  const result = {
    report: reviewReport({
      score: 8,
      verdict: "pass" as never,
      executive_summary: "Buona prova.",
      continuity_alerts: [
        {
          severity: "high" as never,
          bible_entry_id: "",
          quote_excerpt: "occhi verdi",
          conflict_reason: "Prima erano azzurri.",
        },
      ],
      style_critiques: [
        { category: "pacing" as never, quote_excerpt: "lento", suggestion: "Accorcia." },
      ],
      rewrite_instructions: ["Taglia il preambolo."],
    }),
    usage: {
      ...usageTotals(),
      cacheWriteTokens: 0,
      ttftMs: 0,
      durationMs: 0,
      jobId: "",
      sceneId: "",
      tokensIn: 1500,
      tokensOut: 300,
    },
    latencyMs: 2345,
    rawJson: '{"score":8}',
  };

  async function panel() {
    await open();
    return within(
      await screen
        .findByRole("region", { name: "Prova il prompt di critica" })
        .catch(() =>
          screen.getByRole("heading", { name: "Prova il prompt di critica" }).closest("section")!,
        ),
    );
  }

  it("requires the text, then runs with the Reviewer profile and shows the outcome", async () => {
    ProviderService.TestCritique.mockResolvedValue(result);
    const p = await panel();
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    expect(await p.findByText("Incolla il testo da valutare.")).toBeInTheDocument();
    expect(ProviderService.TestCritique).not.toHaveBeenCalled();

    await userEvent.type(p.getByLabelText(/Testo da valutare/), "Era notte.");
    await userEvent.type(p.getByLabelText("Beat della scena"), "Arrivo al porto");
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    await waitFor(() =>
      expect(ProviderService.TestCritique).toHaveBeenCalledWith({
        text: "Era notte.",
        beat: "Arrivo al porto",
        role: "reviewer",
        providerId: "",
        model: "",
      }),
    );
    expect(await p.findByLabelText("Voto 8 su 10")).toBeInTheDocument();
    expect(p.getByLabelText("Verdetto: Superata")).toBeInTheDocument();
    expect(p.getByText("Buona prova.")).toBeInTheDocument();
    expect(p.getByText("Prima erano azzurri.")).toBeInTheDocument();
    expect(p.getByText("Accorcia.")).toBeInTheDocument();
    expect(p.getByText("Taglia il preambolo.")).toBeInTheDocument();
    expect(p.getByLabelText("Ritmo: 6 su 10")).toBeInTheDocument();
    expect(p.getByText(/Latenza 2345 ms · 1500 token in · 300 token out/)).toBeInTheDocument();
    expect(p.getByText('{"score":8}')).toBeInTheDocument();
  });

  it("needs a model when a provider is chosen, and sends both", async () => {
    ProviderService.TestCritique.mockResolvedValue(result);
    const p = await panel();
    await userEvent.type(p.getByLabelText(/Testo da valutare/), "Testo");
    await userEvent.click(p.getByRole("combobox", { name: "Provider per la critica" }));
    await userEvent.click(screen.getByRole("option", { name: "Ollama locale" }));
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    expect(await p.findByText("Scegli o scrivi il modello.")).toBeInTheDocument();
    expect(ProviderService.TestCritique).not.toHaveBeenCalled();
    await userEvent.type(p.getByRole("combobox", { name: "Modello per la critica" }), "qwen3:8b");
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    await waitFor(() =>
      expect(ProviderService.TestCritique).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: "p1", model: "qwen3:8b", beat: "" }),
      ),
    );
  });

  it("warns when the Reviewer has no provider", async () => {
    const p = await panel();
    expect(p.getByText(/Il Reviewer non ha un provider/)).toBeInTheDocument();
  });

  it.each([
    ["review_invalid_json", /Il Revisore non ha restituito un rapporto valido/],
    ["context_overflow", /supera il budget del modello/],
    ["auth", /rifiutato la chiave API/],
  ])("translates the error %s", async (code, expected) => {
    ProviderService.TestCritique.mockRejectedValue(appError(code));
    const p = await panel();
    await userEvent.type(p.getByLabelText(/Testo da valutare/), "Testo");
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    expect(await p.findByText(expected)).toBeInTheDocument();
    expect(p.queryByLabelText(/^Voto/)).not.toBeInTheDocument();
  });

  it("shows a loading state and ignores the answer after «Annulla»", async () => {
    let resolve!: (v: unknown) => void;
    ProviderService.TestCritique.mockImplementation(() => new Promise((r) => (resolve = r)));
    const p = await panel();
    await userEvent.type(p.getByLabelText(/Testo da valutare/), "Testo");
    await userEvent.click(p.getByRole("button", { name: "Esegui" }));
    expect(await p.findByText("Valutazione in corso...")).toBeInTheDocument();
    expect(p.getByRole("button", { name: "Esegui" })).toBeDisabled();
    await userEvent.click(p.getByRole("button", { name: "Annulla" }));
    expect(p.queryByText("Valutazione in corso...")).not.toBeInTheDocument();
    expect(p.getByRole("button", { name: "Esegui" })).toBeEnabled();
    await act(async () => resolve(result));
    expect(p.queryByLabelText(/^Voto/)).not.toBeInTheDocument();
  });

  it("ignores the answer when the window is closed", async () => {
    let resolve!: (v: unknown) => void;
    ProviderService.TestCritique.mockImplementation(() => new Promise((r) => (resolve = r)));
    ProviderService.GetRoleMatrix.mockResolvedValue(roleMatrix());
    const { unmount } = await open();
    await userEvent.type(screen.getByLabelText(/Testo da valutare/), "Testo");
    await userEvent.click(screen.getByRole("button", { name: "Esegui" }));
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    unmount();
    await act(async () => resolve(result));
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});
