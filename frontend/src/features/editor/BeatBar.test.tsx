import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
import { BibleCategory, NodeType, PipelineMode } from "../../lib/backend";
import {
  ProjectService,
  StudioService,
  bibleEntry,
  draft,
  node,
  resetBackend,
  treeNode,
} from "../../test/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { useUiStore } from "../../stores/uiStore";
import { BeatBar } from "./BeatBar";

const TREE = [
  treeNode({ id: "a1", type: NodeType.NodeAct }, [
    treeNode({ id: "c1", type: NodeType.NodeChapter, parentId: "a1" }, [
      treeNode({ id: "s1", parentId: "c1" }),
      treeNode({ id: "s2", parentId: "c1" }),
    ]),
  ]),
];

/** A running job entry of the scene s2. */
function makeRunning() {
  return {
    ...usePipelineStore.getState().byScene.s2,
    jobId: "j9",
    mode: PipelineMode.ModeWriterReview,
    iteration: 0,
    maxLoops: null,
    status: "running" as const,
    stage: "writing",
    proposal: "",
    reasoning: "",
    startedAt: Date.now(),
    firstChunkAt: null,
    finishedAt: null,
    error: null,
    snapshotRevisionId: "",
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
  };
}

async function openScene(over: { beat?: string; bibleIds?: string[] } = {}) {
  ProjectService.GetScene.mockResolvedValueOnce({
    node: node({ id: "s2", title: "Scena s2", beatPrompt: over.beat ?? "Anna incontra Marco" }),
    draft: draft("s2", "bozza", 1),
    bibleIds: over.bibleIds ?? [],
  });
  await act(async () => {
    await useSceneStore.getState().openScene("s2");
  });
}

beforeEach(() => {
  resetBackend();
  useSceneStore.getState().reset();
  usePipelineStore.getState().reset();
  useBibleStore.getState().reset();
  useTreeStore.getState().reset();
  useUiStore.getState().reset();
  useTreeStore.setState({ tree: TREE });
  useBibleStore.setState({
    entries: [
      bibleEntry({ id: "p1", category: BibleCategory.BibleCharacter, name: "Anna" }),
      bibleEntry({ id: "p2", category: BibleCategory.BibleCharacter, name: "Marco" }),
      bibleEntry({ id: "l1", category: BibleCategory.BibleLocation, name: "La torre" }),
    ],
    status: "ready",
  });
});

afterEach(() => {
  usePipelineStore.getState().reset();
});

describe("BeatBar", () => {
  it("shows BEAT SCENA a.b, the beat and the generate buttons", async () => {
    await openScene();
    render(<BeatBar />);
    expect(screen.getByRole("heading", { name: "BEAT SCENA 1.2" })).toBeInTheDocument();
    expect(screen.getByText("Anna incontra Marco")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Genera" })).toBeEnabled();
  });

  it("starts «Write + Review» in writer_review mode", async () => {
    await openScene();
    StudioService.RunScenePipeline.mockResolvedValueOnce("j1");
    render(<BeatBar />);
    const btn = screen.getByRole("button", { name: "Write + Review" });
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    await waitFor(() =>
      expect(StudioService.RunScenePipeline).toHaveBeenCalledWith(
        "s2",
        PipelineMode.ModeWriterReview,
      ),
    );
    expect(usePipelineStore.getState().byScene.s2.mode).toBe(PipelineMode.ModeWriterReview);
  });

  it("runs Auto-Refine when the option is on, and reads the refine cap for the stage label", async () => {
    await openScene();
    ProjectService.GetProjectSettings.mockResolvedValue({
      refineThreshold: 7,
      refineMaxLoops: 2,
      reviewCriteria: [],
      contextParagraphs: 3,
    });
    StudioService.RunScenePipeline.mockResolvedValueOnce("j1");
    render(<BeatBar />);
    const sw = screen.getByRole("switch", { name: "Auto-Refine" });
    expect(sw).not.toBeChecked();
    await userEvent.click(sw);
    await userEvent.click(screen.getByRole("button", { name: "Write + Review" }));
    await waitFor(() =>
      expect(StudioService.RunScenePipeline).toHaveBeenCalledWith(
        "s2",
        PipelineMode.ModeAutoRefine,
      ),
    );
    await waitFor(() => expect(usePipelineStore.getState().byScene.s2.maxLoops).toBe(2));
  });

  it("disables «Write + Review» without a beat and while a job runs, saying why", async () => {
    await openScene({ beat: "" });
    render(<BeatBar />);
    const btn = screen.getByRole("button", { name: "Write + Review" });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAccessibleDescription(/beat/i);
    await act(async () => {
      usePipelineStore.setState({
        byScene: { s2: { ...makeRunning() } },
      });
    });
    expect(screen.getByRole("button", { name: "Write + Review" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("asks for a beat when it is empty", async () => {
    await openScene({ beat: "" });
    render(<BeatBar />);
    expect(screen.getByText(/Nessun beat/)).toBeInTheDocument();
  });

  it("shows only the tagged entries as chips and opens the entry on click", async () => {
    await openScene({ bibleIds: ["p1", "l1", "gone"] });
    render(<BeatBar />);
    const list = screen.getByRole("list", { name: "Schede collegate" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).queryByText("Marco")).toBeNull();
    await userEvent.click(within(list).getByRole("button", { name: "Apri la scheda La torre" }));
    expect(useUiStore.getState().view).toBe("bible");
    expect(useBibleStore.getState().target).toEqual({ id: "l1" });
  });

  it("offers Stop while the job of the scene runs", async () => {
    await openScene();
    usePipelineStore.setState({
      byScene: { s2: { status: "running", jobId: "j1", proposal: "", reasoning: "" } as never },
    });
    render(<BeatBar />);
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Genera" })).toBeNull();
  });

  it("follows the open scene: another scene, another number and other tags", async () => {
    await openScene({ bibleIds: ["p1"] });
    render(<BeatBar />);
    expect(screen.getByRole("heading", { name: "BEAT SCENA 1.2" })).toBeInTheDocument();
    ProjectService.GetScene.mockResolvedValueOnce({
      node: node({ id: "s1", title: "Scena s1", beatPrompt: "Altro" }),
      draft: draft("s1", "x", 1),
      bibleIds: ["p2"],
    });
    await act(async () => {
      await useSceneStore.getState().openScene("s1");
    });
    expect(screen.getByRole("heading", { name: "BEAT SCENA 1.1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apri la scheda Anna" })).toBeNull();
    expect(screen.getByRole("button", { name: "Apri la scheda Marco" })).toBeInTheDocument();
  });
});
