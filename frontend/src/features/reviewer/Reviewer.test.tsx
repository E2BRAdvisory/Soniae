import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));
vi.mock("../../app/viewActions", () => ({ openBibleEntry: vi.fn(async () => undefined) }));

import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  AlertSeverity,
  AuthorType,
  BibleCategory,
  CritiqueCategory,
  JobStatus,
  SceneStatus,
  Verdict,
} from "../../lib/backend";
import { openBibleEntry } from "../../app/viewActions";
import {
  ProjectService,
  StudioService,
  appError,
  bibleEntry,
  draft,
  node,
  resetBackend,
  reviewReport,
} from "../../test/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useReviewerStore } from "../../stores/reviewerStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useSummaryStore } from "../../stores/summaryStore";
import { useTreeStore } from "../../stores/treeStore";
import { ApproveSection } from "./ApproveSection";
import { ReviewerPanel } from "./ReviewerPanel";

const ANNA = bibleEntry({ id: "c1", category: BibleCategory.BibleCharacter, name: "Anna" });

const FULL = reviewReport({
  score: 6,
  verdict: Verdict.VerdictNeedsRefine,
  executive_summary: "Ritmo discontinuo, un conflitto con la scheda di Anna.",
  sub_scores: { pacing: 4, dialogue: 8, consistency: 5, show_dont_tell: 7 },
  continuity_alerts: [
    {
      severity: AlertSeverity.SeverityHigh,
      bible_entry_id: "c1",
      quote_excerpt: "Anna aveva gli occhi azzurri",
      conflict_reason: "La scheda dice occhi verdi.",
    },
    {
      severity: AlertSeverity.SeverityMedium,
      bible_entry_id: "gone",
      quote_excerpt: "",
      conflict_reason: "Scheda cancellata.",
    },
  ],
  style_critiques: [
    {
      category: CritiqueCategory.CritiquePassive,
      quote_excerpt: "la porta fu aperta",
      suggestion: "Usa la forma attiva.",
    },
  ],
  rewrite_instructions: ["Accorcia il primo paragrafo", "Correggi il colore degli occhi"],
});

const stored = (revisionId: string, report = FULL) => ({
  id: "rv-" + revisionId,
  revisionId,
  jobId: "j1",
  score: report.score,
  report,
  createdAt: "2026-11-30T10:00:00Z",
});

async function openScene(over: Partial<ReturnType<typeof node>> = {}) {
  ProjectService.GetScene.mockResolvedValueOnce({
    node: node({ id: "s1", title: "Scena", beatPrompt: "beat", ...over }),
    draft: draft("s1", "bozza", 1),
    bibleIds: [],
  });
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
}

function jobEntry(over: Record<string, unknown> = {}) {
  return {
    jobId: "j9",
    mode: "writer_review",
    iteration: 0,
    maxLoops: null,
    status: "running",
    stage: "writing",
    proposal: "",
    reasoning: "",
    startedAt: 0,
    firstChunkAt: null,
    finishedAt: null,
    error: null,
    snapshotRevisionId: "snap",
    revisionId: "",
    model: "",
    truncated: false,
    partial: false,
    stopping: false,
    cancelRequested: false,
    accepting: false,
    staleBase: false,
    actionError: null,
    confirmOverwrite: false,
    ...over,
  } as never;
}

beforeEach(() => {
  resetBackend();
  vi.mocked(openBibleEntry).mockClear();
  useSceneStore.getState().reset();
  usePipelineStore.getState().reset();
  useReviewerStore.getState().reset();
  useSummaryStore.getState().reset();
  useRevisionsStore.getState().reset();
  useTreeStore.getState().reset();
  useBibleStore.setState({ entries: [ANNA], status: "ready" });
});

afterEach(() => {
  usePipelineStore.getState().reset();
});

describe("ReviewerPanel", () => {
  it("shows score, verdict, summary, sub-scores, findings and instructions of the newest report", async () => {
    // The revision list is loaded by the scene Inspector that hosts the panel.
    useRevisionsStore.setState({
      sceneId: "s1",
      status: "ready",
      items: [
        {
          id: "r2",
          sceneId: "s1",
          versionNum: 2,
          authorType: AuthorType.AuthorWriterAI,
          modelUsed: "m",
          wordCount: 1,
          createdAt: "",
          score: null,
        },
      ],
    });
    StudioService.ListRevisionReviews.mockResolvedValue([stored("r2")]);
    render(<ReviewerPanel />);
    await openScene();

    expect(await screen.findByLabelText("Voto 6 su 10")).toHaveTextContent("6/10");
    expect(screen.getByText("Da migliorare")).toBeInTheDocument();
    expect(screen.getByText(/Ritmo discontinuo/)).toBeInTheDocument();
    expect(await screen.findByText("sulla revisione v2")).toBeInTheDocument();

    const subs = screen.getByRole("list", { name: "Voti per criterio" });
    expect(within(subs).getByRole("progressbar", { name: "Ritmo: 4 su 10" })).toHaveAttribute(
      "aria-valuenow",
      "40",
    );
    expect(within(subs).getAllByRole("listitem")).toHaveLength(4);

    expect(screen.getByText("Avvisi di continuità (2)")).toBeInTheDocument();
    expect(screen.getByLabelText("Gravità alta")).toBeInTheDocument();
    expect(screen.getByLabelText("Gravità media")).toBeInTheDocument();
    expect(screen.getByText("La scheda dice occhi verdi.")).toBeInTheDocument();
    expect(screen.getByText("Scheda eliminata")).toBeInTheDocument();

    expect(screen.getByText("Critiche di stile (1)")).toBeInTheDocument();
    expect(screen.getByText("Forma passiva")).toBeInTheDocument();
    expect(screen.getByText("Usa la forma attiva.")).toBeInTheDocument();

    const steps = screen.getByRole("heading", { name: "Istruzioni di riscrittura" }).parentElement!;
    expect(
      within(steps)
        .getAllByRole("listitem")
        .map((l) => l.textContent),
    ).toEqual(["Accorcia il primo paragrafo", "Correggi il colore degli occhi"]);
  });

  it("shows «Superata» in green for a passing verdict", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([
      stored("r1", reviewReport({ score: 9, verdict: Verdict.VerdictPass })),
    ]);
    render(<ReviewerPanel />);
    await openScene();
    const chip = await screen.findByLabelText("Verdetto: Superata");
    expect(chip).toHaveTextContent("Superata");
    expect(screen.getByLabelText("Voto 9 su 10")).toBeInTheDocument();
  });

  it("opens the Story Bible entry of a continuity alert", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([stored("r1")]);
    render(<ReviewerPanel />);
    await openScene();
    await userEvent.click(await screen.findByRole("button", { name: "Scheda: Anna" }));
    expect(openBibleEntry).toHaveBeenCalledWith("c1");
  });

  it("asks the editor to highlight a quote on click, and all of them on «Evidenzia tutto»", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([stored("r1")]);
    render(<ReviewerPanel />);
    await openScene();
    await userEvent.click(
      await screen.findByRole("button", {
        name: "Evidenzia nel testo: Anna aveva gli occhi azzurri",
      }),
    );
    expect(useReviewerStore.getState().highlight?.quotes).toEqual(["Anna aveva gli occhi azzurri"]);

    await userEvent.click(screen.getByRole("button", { name: "Evidenzia tutto nel testo" }));
    expect(useReviewerStore.getState().highlight?.quotes).toEqual([
      "Anna aveva gli occhi azzurri",
      "la porta fu aperta",
    ]);

    act(() => useReviewerStore.getState().setHighlightMatches(1));
    expect(screen.getByText("1 passo evidenziato nell'editor.")).toBeInTheDocument();
    act(() => useReviewerStore.getState().setHighlightMatches(0));
    expect(screen.getByText(/Passo non trovato nell'editor/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Togli" }));
    expect(useReviewerStore.getState().highlight).toBeNull();
  });

  it("updates on the live report and shows the progress while the Reviewer works", async () => {
    render(<ReviewerPanel />);
    await openScene();
    expect(await screen.findByText(/Nessun rapporto del Revisore/)).toBeInTheDocument();

    act(() => {
      usePipelineStore.setState({ byScene: { s1: jobEntry({ stage: "reviewing" }) } });
    });
    expect(screen.getByRole("progressbar", { name: "Revisione in corso" })).toBeInTheDocument();

    act(() =>
      useReviewerStore.getState().applyReport({
        jobId: "j9",
        sceneId: "s1",
        revisionId: "rLive",
        report: reviewReport({ score: 8, verdict: Verdict.VerdictPass }),
      }),
    );
    expect(await screen.findByLabelText("Voto 8 su 10")).toBeInTheDocument();
  });

  it("shows the report of the proposal waiting for a decision, and says when it is another one", async () => {
    StudioService.ListRevisionReviews.mockResolvedValue([
      stored("r2", reviewReport({ score: 9, verdict: Verdict.VerdictPass })),
      stored("r1", reviewReport({ score: 3 })),
    ]);
    render(<ReviewerPanel />);
    await openScene();
    expect(await screen.findByLabelText("Voto 9 su 10")).toBeInTheDocument();

    act(() => {
      usePipelineStore.setState({
        byScene: { s1: jobEntry({ status: "completed", stage: "completed", revisionId: "r1" }) },
      });
    });
    expect(screen.getByLabelText("Voto 3 su 10")).toBeInTheDocument();

    act(() => {
      usePipelineStore.setState({
        byScene: { s1: jobEntry({ status: "completed", stage: "completed", revisionId: "rNew" }) },
      });
    });
    expect(screen.getByText(/riguarda una revisione precedente/)).toBeInTheDocument();
  });

  it("never shows the reports of another scene while the right ones load", async () => {
    useReviewerStore.setState({
      sceneId: "other",
      items: [{ ...stored("rX"), id: "x" }],
      status: "ready",
    });
    let finish: (v: unknown) => void = () => undefined;
    StudioService.ListRevisionReviews.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    render(<ReviewerPanel />);
    await openScene();
    expect(screen.queryByLabelText(/^Voto/)).toBeNull();
    await act(async () => finish([]));
  });

  it("reports a load error and retries", async () => {
    StudioService.ListRevisionReviews.mockRejectedValueOnce(appError("internal"));
    render(<ReviewerPanel />);
    await openScene();
    expect(await screen.findByRole("alert")).toHaveTextContent(/Errore interno/);
    StudioService.ListRevisionReviews.mockResolvedValue([stored("r1")]);
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByLabelText("Voto 6 su 10")).toBeInTheDocument();
  });
});

describe("ApproveSection", () => {
  const approvedResult = {
    node: node({ id: "s1", status: SceneStatus.StatusApproved, activeRevisionId: "rA" }),
    revision: { id: "rA" },
    summaryJobId: "sj1",
  };

  it("approves the active revision, then tells that the Rolling Summary is updated with its facts", async () => {
    render(<ApproveSection />);
    await openScene({ activeRevisionId: "r0" });
    StudioService.ApproveScene.mockResolvedValue(approvedResult);
    StudioService.GetJob.mockResolvedValue({
      jobId: "sj1",
      sceneId: "s1",
      status: JobStatus.JobRunning,
      facts: [],
    });
    await userEvent.click(
      screen.getByRole("button", { name: "✓ Approva & Aggiorna Rolling Summary" }),
    );
    expect(StudioService.ApproveScene).toHaveBeenCalledWith("s1", "r0");
    expect(await screen.findByText("Aggiornamento del Rolling Summary…")).toBeInTheDocument();

    StudioService.GetJob.mockResolvedValue({
      jobId: "sj1",
      sceneId: "s1",
      status: JobStatus.JobCompleted,
      facts: ["Anna ha la chiave"],
    });
    act(() => {
      // the stage event of the job is routed by summaryStore; here the read is enough
      void useSummaryStore.getState().track("s1", "sj1");
    });
    expect(await screen.findByText("Rolling Summary aggiornato.")).toBeInTheDocument();
    expect(screen.getByText("Anna ha la chiave")).toBeInTheDocument();
    expect(screen.getByText(/Scena approvata/)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "✓ Approva & Aggiorna Rolling Summary" }),
    ).toBeDisabled();
  });

  it("keeps the scene approved and shows the error when the Summarizer fails", async () => {
    render(<ApproveSection />);
    await openScene();
    StudioService.ApproveScene.mockResolvedValue(approvedResult);
    StudioService.GetJob.mockResolvedValue({
      jobId: "sj1",
      sceneId: "s1",
      status: JobStatus.JobFailed,
      errorCode: "summary_invalid_json",
      facts: [],
    });
    await userEvent.click(
      screen.getByRole("button", { name: "✓ Approva & Aggiorna Rolling Summary" }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "La scena è approvata, ma il riassunto non è stato aggiornato.",
    );
    expect(alert).toHaveTextContent(/Riassuntore/);
    expect(useSceneStore.getState().node?.status).toBe(SceneStatus.StatusApproved);
  });

  it("shows the reason when the approval is refused", async () => {
    render(<ApproveSection />);
    await openScene();
    StudioService.ApproveScene.mockRejectedValue(appError("scene_busy"));
    await userEvent.click(
      screen.getByRole("button", { name: "✓ Approva & Aggiorna Rolling Summary" }),
    );
    await waitFor(() => expect(useSceneStore.getState().metaError).toMatch(/già in corso/));
    expect(useSceneStore.getState().node?.status).toBe(SceneStatus.StatusDraft);
  });

  it("is disabled while a job runs and while a proposal waits for a decision, saying why", async () => {
    render(<ApproveSection />);
    await openScene();
    const btn = () => screen.getByRole("button", { name: "✓ Approva & Aggiorna Rolling Summary" });
    expect(btn()).toBeEnabled();

    act(() => usePipelineStore.setState({ byScene: { s1: jobEntry() } }));
    expect(btn()).toBeDisabled();
    expect(screen.getByText(/Attendi la fine del job/)).toBeInTheDocument();

    act(() =>
      usePipelineStore.setState({
        byScene: { s1: jobEntry({ status: "completed", stage: "completed" }) },
      }),
    );
    expect(btn()).toBeDisabled();
    expect(screen.getByText(/Accetta o scarta la proposta/)).toBeInTheDocument();
  });

  it("drops the summary feedback when the scene is no longer approved", async () => {
    render(<ApproveSection />);
    await openScene({ status: SceneStatus.StatusApproved });
    act(() =>
      useSummaryStore.setState({
        byScene: {
          s1: { jobId: "sj1", status: "completed", facts: [], error: null, errorCode: null },
        },
      }),
    );
    expect(screen.getByText("Rolling Summary aggiornato.")).toBeInTheDocument();
    act(() =>
      useSceneStore.setState({ node: node({ id: "s1", status: SceneStatus.StatusDraft }) }),
    );
    expect(screen.queryByText("Rolling Summary aggiornato.")).toBeNull();
  });
});
