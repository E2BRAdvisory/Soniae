import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
vi.mock("../../lib/events", async (orig) => ({
  ...(await orig<typeof import("../../lib/events")>()),
  onEvent: (await import("../../test/backend")).onEvent,
}));
vi.mock("../../lib/canonicalize", () => ({
  canonicalize: vi.fn(async (md: string) => md.trim()),
}));

import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PipelineMode } from "../../lib/backend";
import {
  ProjectService,
  StudioService,
  appError,
  draft,
  resetBackend,
  scene,
} from "../../test/backend";
import { usePipelineStore, type SceneJob } from "../../stores/pipelineStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { registerEditorSource, useSceneStore } from "../../stores/sceneStore";
import { ProposalPane } from "./ProposalPane";

const BASE = "Uno.\n\nVecchio due.\n\nTre.";
const PROPOSAL = "Uno.\n\nNuovo due.\n\nTre.\n\nQuarto.";

function job(over: Partial<SceneJob> = {}): SceneJob {
  return {
    jobId: "j1",
    mode: PipelineMode.ModeWriter,
    iteration: 0,
    maxLoops: null,
    status: "completed",
    stage: "completed",
    proposal: PROPOSAL,
    reasoning: "",
    startedAt: 0,
    firstChunkAt: null,
    finishedAt: 1,
    error: null,
    snapshotRevisionId: "snap1",
    revisionId: "rev1",
    model: "gemma3",
    truncated: false,
    partial: false,
    stopping: false,
    cancelRequested: false,
    accepting: false,
    staleBase: false,
    actionError: null,
    confirmOverwrite: false,
    pendingMerged: null,
    ...over,
  };
}

function setJob(over: Partial<SceneJob> = {}) {
  usePipelineStore.setState({ byScene: { s1: job(over) } });
}

async function openScene() {
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", BASE, 3));
  await act(async () => {
    await useSceneStore.getState().openScene("s1");
  });
}

async function showDiff(u: ReturnType<typeof userEvent.setup>) {
  await u.click(screen.getByRole("tab", { name: "Diff" }));
  await screen.findByRole("group", { name: /^Modifica 1 di/ });
}

beforeEach(() => {
  resetBackend();
  usePipelineStore.getState().reset();
  useSceneStore.getState().reset();
  useRevisionsStore.getState().reset();
  ProjectService.GetRevision.mockImplementation(async (id: string) => ({
    id,
    sceneId: "s1",
    versionNum: 1,
    contentMd: id === "snap1" ? BASE : PROPOSAL,
    modelUsed: "",
  }));
  StudioService.AcceptMerge.mockImplementation(
    async (sceneId: string, _base: string, md: string) => ({
      revision: { id: "r9" },
      draft: draft(sceneId, md, 4),
    }),
  );
});

describe("ProposalPane: diff of the proposal", () => {
  it("has the Diff tab only once the proposal is complete", async () => {
    setJob({ status: "running", stage: "writing", proposal: "In corso" });
    render(<ProposalPane sceneId="s1" />);
    expect(screen.queryByRole("tab", { name: "Diff" })).not.toBeInTheDocument();
    expect(ProjectService.GetRevision).not.toHaveBeenCalled();

    act(() => setJob());
    expect(screen.getByRole("tab", { name: "Testo", selected: true })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Diff" })).toBeInTheDocument();
  });

  it("reads the author's text from the snapshot and shows the blocks that differ", async () => {
    await openScene();
    setJob();
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);

    expect(ProjectService.GetRevision).toHaveBeenCalledWith("snap1");
    expect(screen.getByRole("group", { name: "Modifica 1 di 2: modificato" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Modifica 2 di 2: aggiunto" })).toBeInTheDocument();
  });

  it("«Applica selezione» sends the merged text through AcceptMerge", async () => {
    await openScene();
    setJob();
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);

    await u.click(screen.getByRole("button", { name: "Rifiuta la modifica 1" }));
    await u.click(screen.getByRole("button", { name: "Applica selezione" }));

    await waitFor(() => expect(StudioService.AcceptMerge).toHaveBeenCalledTimes(1));
    expect(StudioService.AcceptMerge).toHaveBeenCalledWith(
      "s1",
      "snap1",
      "Uno.\n\nVecchio due.\n\nTre.\n\nQuarto.",
    );
    // Same path as «Accetta proposta»: the draft takes the merged text, the entry goes away.
    await waitFor(() => expect(usePipelineStore.getState().byScene.s1).toBeUndefined());
    expect(useSceneStore.getState().loadedContent).toBe("Uno.\n\nVecchio due.\n\nTre.\n\nQuarto.");
    expect(useSceneStore.getState().node?.activeRevisionId).toBe("r9");
  });

  it("splits a proposal with single newlines into paragraphs before the diff", async () => {
    await openScene();
    setJob({ proposal: "Uno.\nNuovo due.\nTre." });
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);

    // One changed paragraph, not one block for the whole text.
    expect(screen.getByRole("group", { name: "Modifica 1 di 1: modificato" })).toBeInTheDocument();
    await u.click(screen.getByRole("button", { name: "Applica selezione" }));
    await waitFor(() =>
      expect(StudioService.AcceptMerge).toHaveBeenCalledWith(
        "s1",
        "snap1",
        "Uno.\n\nNuovo due.\n\nTre.",
      ),
    );
  });

  it("«Accetta proposta» still accepts the whole proposal", async () => {
    await openScene();
    setJob();
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);
    await u.click(screen.getByRole("button", { name: "Rifiuta tutto" }));
    await u.click(screen.getByRole("button", { name: "Accetta proposta" }));
    await waitFor(() =>
      expect(StudioService.AcceptMerge).toHaveBeenCalledWith("s1", "snap1", PROPOSAL),
    );
  });

  it("keeps the selection through the «unsaved text» confirmation", async () => {
    await openScene();
    setJob();
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);
    // The editor holds text that is not stored yet.
    const unregister = registerEditorSource(
      useSceneStore.getState().editorKey,
      () => "Testo appena digitato",
    );

    await u.click(screen.getByRole("button", { name: "Rifiuta la modifica 2" }));
    await u.click(screen.getByRole("button", { name: "Applica selezione" }));
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(/modifiche non salvate/);

    await u.click(screen.getByRole("button", { name: "Accetta e sostituisci" }));
    await waitFor(() =>
      expect(StudioService.AcceptMerge).toHaveBeenCalledWith(
        "s1",
        "snap1",
        "Uno.\n\nNuovo due.\n\nTre.",
      ),
    );
    unregister();
  });

  it("a stale base reloads the scene and keeps the proposal on screen", async () => {
    await openScene();
    setJob();
    StudioService.AcceptMerge.mockRejectedValueOnce(appError("stale_base"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "Bozza cambiata", 5));
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await showDiff(u);
    await u.click(screen.getByRole("button", { name: "Applica selezione" }));

    expect(await screen.findByText(/La bozza è cambiata dopo l'avvio/)).toBeInTheDocument();
    await waitFor(() => expect(useSceneStore.getState().loadedContent).toBe("Bozza cambiata"));
    expect(usePipelineStore.getState().byScene.s1?.staleBase).toBe(true);
    expect(screen.getByRole("button", { name: "Applica selezione" })).toBeDisabled();
  });

  it("shows why the diff is missing when the author's text cannot be read", async () => {
    setJob();
    ProjectService.GetRevision.mockRejectedValue(appError("not_found"));
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await u.click(screen.getByRole("tab", { name: "Diff" }));
    expect(await screen.findByText(/Elemento non trovato/)).toBeInTheDocument();
    // The whole proposal can still be accepted or discarded.
    expect(screen.getByRole("button", { name: "Accetta proposta" })).toBeEnabled();
  });

  it("says so when the job has no snapshot revision", async () => {
    setJob({ snapshotRevisionId: "" });
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await u.click(screen.getByRole("tab", { name: "Diff" }));
    expect(await screen.findByText(/Non trovo la versione del tuo testo/)).toBeInTheDocument();
  });

  it("with no differences there is nothing to apply", async () => {
    await openScene();
    setJob({ proposal: BASE });
    const u = userEvent.setup();
    render(<ProposalPane sceneId="s1" />);
    await u.click(screen.getByRole("tab", { name: "Diff" }));
    expect(await screen.findByText(/Nessuna differenza/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Applica selezione" })).toBeDisabled();
  });
});
