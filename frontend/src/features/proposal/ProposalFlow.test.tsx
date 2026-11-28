import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));
vi.mock("../../lib/canonicalize", () => ({
  canonicalize: vi.fn(async (md: string) => `CANON:${md}`),
}));
vi.mock("../editor/MilkdownEditor", async () => {
  const React = await import("react");
  return {
    default: function FakeEditor(props: {
      initialValue: string;
      editorKey: number;
      readOnly?: boolean;
      onChange: (md: string, key: number) => void;
      onReady: (canonical: string, key: number) => void;
    }) {
      const ref = React.useRef<HTMLTextAreaElement>(null);
      const { initialValue, editorKey, onReady } = props;
      const { registerEditorSource } = React.useMemo(
        () => ({
          registerEditorSource: (
            globalThis as never as { __reg: (k: number, r: () => string) => () => void }
          ).__reg,
        }),
        [],
      );
      React.useEffect(() => {
        onReady(initialValue, editorKey);
        return registerEditorSource(editorKey, () => ref.current?.value ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return (
        <textarea
          ref={ref}
          aria-label="Testo della scena"
          defaultValue={initialValue}
          readOnly={props.readOnly}
          onChange={(e) => props.onChange(e.target.value, editorKey)}
        />
      );
    },
  };
});

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { EVENTS } from "../../lib/events";
import {
  AppService,
  ProjectService,
  StudioService,
  appError,
  draft,
  emit,
  node,
  resetBackend,
} from "../../test/backend";
import { usePipelineEvents } from "../../app/usePipelineEvents";
import { usePipelineStore } from "../../stores/pipelineStore";
import { registerEditorSource, useSceneStore } from "../../stores/sceneStore";
import { useStatsStore } from "../../stores/statsStore";
import { useTreeStore } from "../../stores/treeStore";
import { useUiStore } from "../../stores/uiStore";
import { EditorPane } from "../editor/EditorPane";

(globalThis as never as { __reg: typeof registerEditorSource }).__reg = registerEditorSource;

const realNow = performance.now.bind(performance);

function Harness() {
  usePipelineEvents();
  return <EditorPane />;
}

const stage = (s: string, jobId = "j1") =>
  emit(EVENTS.pipelineStage, { jobId, sceneId: "s1", stage: s, iteration: 0 });
const chunk = (delta: string, reasoningDelta = "", jobId = "j1") =>
  emit(EVENTS.writerChunk, { jobId, sceneId: "s1", delta, reasoningDelta });

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

const editor = () => screen.getByRole("textbox", { name: "Testo della scena", hidden: true });
const proposal = () => screen.getByRole("region", { name: "Proposta AI" });

async function openScene(beat = "Il beat") {
  ProjectService.GetScene.mockResolvedValueOnce({
    node: node({ id: "s1", title: "Scena s1", beatPrompt: beat }),
    draft: draft("s1", "La bozza dell'autore", 3),
    bibleIds: null,
  });
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
  await settle();
}

async function clickGenera() {
  StudioService.RunScenePipeline.mockResolvedValueOnce("j1");
  await act(async () => {
    screen.getByRole("button", { name: "Genera" }).click();
    await vi.advanceTimersByTimeAsync(0);
  });
}

function jobInfo(over: Record<string, unknown> = {}) {
  return {
    jobId: "j1",
    sceneId: "s1",
    mode: "writer",
    stage: "completed",
    status: "completed",
    startedAt: "2026-11-28T10:00:00Z",
    finishedAt: "2026-11-28T10:00:05Z",
    snapshotRevisionId: "snap1",
    revisionId: "rev1",
    model: "gemma3",
    truncated: false,
    errorCode: "",
    ...over,
  };
}

async function finishWith(text: string, info: Record<string, unknown> = {}) {
  StudioService.GetJob.mockResolvedValue(jobInfo(info));
  ProjectService.GetRevision.mockResolvedValue({
    id: "rev1",
    sceneId: "s1",
    contentMd: text,
    modelUsed: "gemma3",
  });
  await act(async () => {
    stage("completed");
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(async () => {
  await import("../editor/MilkdownEditor");
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
      "Date",
      "requestAnimationFrame",
      "cancelAnimationFrame",
    ],
  });
  resetBackend();
  usePipelineStore.getState().reset();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useStatsStore.getState().reset();
  useUiStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Genera", () => {
  it("is disabled with an explanation when the beat is empty", async () => {
    render(<Harness />);
    await openScene("  ");
    const button = screen.getByRole("button", { name: "Genera" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(/Scrivi prima il beat/);
  });

  it("locks the editor, shows Stop and the proposal side by side", async () => {
    render(<Harness />);
    await openScene();
    expect(editor()).not.toHaveAttribute("readonly");
    await clickGenera();

    expect(StudioService.RunScenePipeline).toHaveBeenCalledWith("s1", "writer");
    expect(editor()).toHaveAttribute("readonly");
    expect(screen.getByText("La tua bozza (sola lettura)")).toBeInTheDocument();
    expect(within(proposal()).getByRole("button", { name: "Stop" })).toBeInTheDocument();

    await act(async () => {
      stage("assembling");
    });
    expect(within(proposal()).getByText("Preparazione del contesto")).toBeInTheDocument();
    await act(async () => {
      stage("writing");
      chunk("Prima parte ", "ragiono...");
      await vi.advanceTimersByTimeAsync(16);
    });
    expect(within(proposal()).getByText("Scrittura")).toBeInTheDocument();
    expect(proposal()).toHaveTextContent("Prima parte");
    expect(screen.getByText("Ragionamento del modello")).toBeInTheDocument();
    expect(proposal()).toHaveTextContent("ragiono...");
    // The author's text is untouched while streaming.
    expect(editor()).toHaveValue("La bozza dell'autore");
  });

  it("starts with Ctrl+Enter", async () => {
    render(<Harness />);
    await openScene();
    StudioService.RunScenePipeline.mockResolvedValueOnce("j1");
    await act(async () => {
      fireEvent.keyDown(window, { key: "Enter", ctrlKey: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(StudioService.RunScenePipeline).toHaveBeenCalledTimes(1);
  });

  it("shows why it did not start when the draft cannot be saved", async () => {
    render(<Harness />);
    await openScene();
    fireEvent.change(editor(), { target: { value: "testo nuovo" } });
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await act(async () => {
      screen.getByRole("button", { name: "Genera" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(StudioService.RunScenePipeline).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/non è partita/);
    expect(editor()).not.toHaveAttribute("readonly");
  });
});

describe("proposal view", () => {
  it("shows the formatted proposal at completion with throughput, then accepts it in block", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await act(async () => {
      stage("writing");
      chunk("x".repeat(70));
      await vi.advanceTimersByTimeAsync(16);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(within(proposal()).getByRole("status", { name: "Velocità" }).textContent).toMatch(
      /^≈ \d+ token\/s$/,
    );

    await finishWith("Una frase con **forza**.\n\nSeconda riga.");
    expect(within(proposal()).getByText("Completato")).toBeInTheDocument();
    expect(proposal().querySelector("strong")).toHaveTextContent("forza");
    expect(within(proposal()).getByRole("status", { name: "Velocità" }).textContent).toMatch(
      /^≈ 11 token in 2,0 s/,
    );
    // The draft stays locked until the author decides.
    expect(editor()).toHaveAttribute("readonly");

    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Una frase con **forza**.\n\nSeconda riga.", 8),
    });
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Accetta proposta" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(StudioService.AcceptMerge).toHaveBeenCalledWith(
      "s1",
      "snap1",
      "CANON:Una frase con **forza**.\n\nSeconda riga.",
    );
    expect(screen.queryByRole("region", { name: "Proposta AI" })).not.toBeInTheDocument();
    expect(editor()).toHaveValue("CANON:Una frase con **forza**.\n\nSeconda riga.");
    expect(editor()).not.toHaveAttribute("readonly");
    expect(screen.getByText(/Proposta accettata/)).toBeInTheDocument();
  });

  it("saves what the editor holds at the click (debounce) and shows paragraphs the model glued together", async () => {
    render(<Harness />);
    await openScene();
    // Typed, but Milkdown has not reported it yet: no change event reaches the store.
    (editor() as HTMLTextAreaElement).value = "La bozza dell'autore, con una frase appena digitata";
    await clickGenera();
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ contentMd: "La bozza dell'autore, con una frase appena digitata" }),
    );
    expect(editor()).toHaveAttribute("readonly");

    await finishWith("Primo paragrafo.\nSecondo paragrafo.");
    expect(proposal().querySelectorAll("article p")).toHaveLength(2);
  });

  it("asks before replacing text the editor holds and the author has not saved", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await finishWith("Proposta AI");
    (editor() as HTMLTextAreaElement).value = "testo non salvato";
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Proposta AI", 8),
    });

    await act(async () => {
      within(proposal()).getByRole("button", { name: "Accetta proposta" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
    expect(within(proposal()).getByRole("alert")).toHaveTextContent(/modifiche non salvate/);

    await act(async () => {
      within(proposal()).getByRole("button", { name: "Annulla" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(proposal()).queryByRole("alert")).not.toBeInTheDocument();

    await act(async () => {
      within(proposal()).getByRole("button", { name: "Accetta proposta" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Accetta e sostituisci" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(StudioService.AcceptMerge).toHaveBeenCalledTimes(1);
  });

  it("warns when the output was truncated", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await finishWith("Testo tagliato", { truncated: true });
    expect(within(proposal()).getByText(/limite di token di output/)).toBeInTheDocument();
  });

  it("stale_base keeps the proposal visible and says so", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await finishWith("Proposta da non perdere");
    StudioService.AcceptMerge.mockRejectedValue(appError("stale_base"));
    ProjectService.GetScene.mockResolvedValueOnce({
      node: node({ id: "s1", title: "Scena s1", beatPrompt: "Il beat" }),
      draft: draft("s1", "Bozza cambiata", 7),
      bibleIds: null,
    });
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Accetta proposta" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    await settle();
    expect(within(proposal()).getByRole("alert")).toHaveTextContent(
      "La bozza è cambiata dopo l'avvio della generazione",
    );
    expect(proposal()).toHaveTextContent("Proposta da non perdere");
    expect(within(proposal()).getByRole("button", { name: "Accetta proposta" })).toBeDisabled();
    expect(editor()).toHaveValue("Bozza cambiata");
    expect(editor()).not.toHaveAttribute("readonly");
  });

  it("«Scarta» goes back to the draft", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await finishWith("Proposta");
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Scarta" }).click();
    });
    expect(screen.queryByRole("region", { name: "Proposta AI" })).not.toBeInTheDocument();
    expect(editor()).toHaveValue("La bozza dell'autore");
    expect(editor()).not.toHaveAttribute("readonly");
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
  });

  it("«Rigenera» starts a new job", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await finishWith("Proposta");
    StudioService.RunScenePipeline.mockResolvedValueOnce("j2");
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Rigenera" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(StudioService.RunScenePipeline).toHaveBeenCalledTimes(2);
    expect(within(proposal()).getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });
});

describe("Stop and errors", () => {
  it("Stop interrupts, says nothing was saved and offers «Rigenera»", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await act(async () => {
      chunk("parziale");
      await vi.advanceTimersByTimeAsync(16);
    });
    StudioService.GetJob.mockResolvedValue(jobInfo({ status: "running", finishedAt: null }));
    await act(async () => {
      within(proposal()).getByRole("button", { name: "Stop" }).click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(StudioService.CancelJob).toHaveBeenCalledWith("j1");
    await act(async () => {
      emit(EVENTS.pipelineError, {
        jobId: "j1",
        sceneId: "s1",
        code: "canceled",
        message: "canceled",
      });
    });
    expect(
      within(proposal()).getByText("Generazione interrotta: nessuna proposta salvata."),
    ).toBeInTheDocument();
    expect(proposal()).not.toHaveTextContent("parziale");
    expect(within(proposal()).getByRole("button", { name: "Rigenera" })).toBeInTheDocument();
    expect(editor()).not.toHaveAttribute("readonly");
  });

  it.each([
    ["role_not_configured", /Model Matrix/, true],
    ["auth", /chiave API/, true],
    ["provider_unavailable", /non risponde/, true],
    ["keyring_unavailable", /portachiavi/, true],
    ["reasoning_exhausted", /sforzo di ragionamento del Writer su «none»/, false],
    ["context_overflow", /paragrafi di contesto/, false],
    ["invalid_input", /Manca il beat/, false],
  ])("%s: message and useful action", async (code, text, matrix) => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await act(async () => {
      emit(EVENTS.pipelineError, { jobId: "j1", sceneId: "s1", code, message: code });
    });
    const alert = within(proposal()).getByRole("alert");
    expect(alert).toHaveTextContent(text);
    const open = within(alert).queryByRole("button", { name: "Apri Model Matrix" });
    expect(Boolean(open)).toBe(matrix);
    if (open) {
      await act(async () => {
        open.click();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(AppService.OpenModelMatrix).toHaveBeenCalledTimes(1);
    }
    expect(editor()).not.toHaveAttribute("readonly");
  });
});

describe("rendering budget (NFR: < 16 ms per batch)", () => {
  it("updates a 10,000-character stream in well under 16 ms per 25 ms batch", async () => {
    render(<Harness />);
    await openScene();
    await clickGenera();
    await act(async () => {
      stage("writing");
    });
    const batch = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4); // ~228 chars
    const times: number[] = [];
    for (let i = 0; i < 44; i++) {
      const t0 = realNow();
      await act(async () => {
        chunk(batch);
        await vi.advanceTimersByTimeAsync(25);
      });
      times.push(realNow() - t0);
    }
    expect(proposal().textContent?.length).toBeGreaterThan(10_000);
    const max = Math.max(...times);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    console.info(
      `stream batch update: avg ${avg.toFixed(2)} ms, max ${max.toFixed(2)} ms over ${times.length} batches (~10k chars)`,
    );
    expect(max).toBeLessThan(16);

    // Completion renders the whole text as Markdown once.
    const long = Array.from({ length: 60 }, (_, i) =>
      `Paragrafo ${i} con *enfasi* e **forza**. `.repeat(5),
    ).join("\n\n");
    const t0 = realNow();
    await finishWith(long);
    const render1 = realNow() - t0;
    console.info(`markdown render of ${long.length} chars: ${render1.toFixed(2)} ms`);
    expect(render1).toBeLessThan(100);
  });
});
