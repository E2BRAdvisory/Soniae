import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));
vi.mock("../lib/canonicalize", () => ({
  canonicalize: vi.fn(async (md: string) => `CANON:${md}`),
}));

import { act } from "@testing-library/react";
import { JobStatus, PipelineMode } from "../lib/backend";
import { EVENTS } from "../lib/events";
import {
  ProjectService,
  StudioService,
  appError,
  draft,
  emit,
  listenerCount,
  node,
  resetBackend,
  reviewReport,
} from "../test/backend";
import {
  BEAT_MISSING_TEXT,
  CANCELED_TEXT,
  PARTIAL_READ_FAILED_TEXT,
  STALE_BASE_TEXT,
  startPipelineListeners,
  usePipelineStore,
} from "./pipelineStore";
import { useReviewerStore } from "./reviewerStore";
import { registerEditorSource, useSceneStore } from "./sceneStore";
import { useStatsStore } from "./statsStore";
import { useTreeStore } from "./treeStore";

const stage = (sceneId: string, jobId: string, s: string, iteration = 0) =>
  emit(EVENTS.pipelineStage, { jobId, sceneId, stage: s, iteration });
const reportEvent = (sceneId: string, jobId: string, revisionId = "rev1") =>
  emit(EVENTS.reviewerReport, { jobId, sceneId, revisionId, report: reviewReport({ score: 5 }) });
const chunk = (sceneId: string, jobId: string, delta: string, reasoningDelta = "") =>
  emit(EVENTS.writerChunk, { jobId, sceneId, delta, reasoningDelta });
const errorEvent = (sceneId: string, jobId: string, code: string) =>
  emit(EVENTS.pipelineError, { jobId, sceneId, code, message: code });
const frame = () => act(() => vi.advanceTimersByTimeAsync(16));
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));

function sceneWithBeat(id: string, content = "bozza", beat = "Il beat") {
  return {
    node: node({ id, title: `Scena ${id}`, beatPrompt: beat }),
    draft: draft(id, content, 4),
    bibleIds: null,
  };
}

async function open(id = "s1", content = "bozza", beat = "Il beat") {
  ProjectService.GetScene.mockResolvedValueOnce(sceneWithBeat(id, content, beat));
  await act(async () => {
    await useSceneStore.getState().openScene(id);
  });
}

const job = (id = "s1") => usePipelineStore.getState().byScene[id];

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
    model: "gemma",
    truncated: false,
    errorCode: "",
    iteration: 0,
    facts: [],
    partial: false,
    ...over,
  };
}

/** Starts a job on the open scene and returns once the jobId is known. */
async function start(jobId = "j1") {
  StudioService.RunScenePipeline.mockResolvedValueOnce(jobId);
  let ok = false;
  await act(async () => {
    ok = await usePipelineStore.getState().generate();
  });
  return ok;
}

let off: () => void;

beforeEach(() => {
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
  useReviewerStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
  off = startPipelineListeners();
});

afterEach(() => {
  off();
  vi.useRealTimers();
});

describe("pipelineStore: start", () => {
  it("subscribes the three events once and unsubscribes them", () => {
    expect(listenerCount(EVENTS.pipelineStage)).toBe(1);
    expect(listenerCount(EVENTS.writerChunk)).toBe(1);
    expect(listenerCount(EVENTS.reviewerReport)).toBe(1);
    expect(listenerCount(EVENTS.pipelineError)).toBe(1);
    expect(listenerCount(EVENTS.configChanged)).toBe(1);
    off();
    expect(listenerCount(EVENTS.pipelineStage)).toBe(0);
    expect(listenerCount(EVENTS.writerChunk)).toBe(0);
    expect(listenerCount(EVENTS.reviewerReport)).toBe(0);
    expect(listenerCount(EVENTS.pipelineError)).toBe(0);
    expect(listenerCount(EVENTS.configChanged)).toBe(0);
  });

  it("refuses an empty beat without calling the backend", async () => {
    await open("s1", "bozza", "   ");
    let ok = true;
    await act(async () => {
      ok = await usePipelineStore.getState().generate();
    });
    expect(ok).toBe(false);
    expect(StudioService.RunScenePipeline).not.toHaveBeenCalled();
    expect(usePipelineStore.getState().startNotice).toEqual({
      sceneId: "s1",
      text: BEAT_MISSING_TEXT,
    });
    expect(job()).toBeUndefined();
  });

  it("saves draft and beat BEFORE RunScenePipeline", async () => {
    await open("s1", "bozza", "Il beat");
    const key = useSceneStore.getState().editorKey;
    useSceneStore.getState().setContent("bozza modificata", key);
    useSceneStore.getState().setBeat("Beat nuovo");
    ProjectService.UpdateNode.mockResolvedValue(node({ id: "s1", beatPrompt: "Beat nuovo" }));
    const order: string[] = [];
    ProjectService.SaveDraft.mockImplementation(async (i: { contentMd: string }) => {
      order.push("SaveDraft");
      return draft("s1", i.contentMd, 5);
    });
    ProjectService.UpdateNode.mockImplementation(async () => {
      order.push("UpdateNode");
      return node({ id: "s1", beatPrompt: "Beat nuovo" });
    });
    StudioService.RunScenePipeline.mockImplementation(async () => {
      order.push("Run");
      return "j1";
    });
    await act(async () => {
      await usePipelineStore.getState().generate();
    });
    expect(order.at(-1)).toBe("Run");
    expect(order).toContain("SaveDraft");
    expect(order).toContain("UpdateNode");
    expect(StudioService.RunScenePipeline).toHaveBeenCalledWith("s1", "writer");
  });

  it("does not start when the flush fails and keeps the text", async () => {
    await open();
    useSceneStore.getState().setContent("testo non salvato", useSceneStore.getState().editorKey);
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    let ok = true;
    await act(async () => {
      ok = await usePipelineStore.getState().generate();
    });
    expect(ok).toBe(false);
    expect(StudioService.RunScenePipeline).not.toHaveBeenCalled();
    expect(usePipelineStore.getState().startNotice?.text).toMatch(/non è partita/);
    expect(job()).toBeUndefined();
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("reports a refused start (scene_busy) as a failed job with its code", async () => {
    await open();
    StudioService.RunScenePipeline.mockRejectedValueOnce(appError("role_not_configured"));
    await act(async () => {
      await usePipelineStore.getState().generate();
    });
    expect(job().status).toBe("failed");
    expect(job().error?.code).toBe("role_not_configured");
    expect(useSceneStore.getState().locked).toBe(false);
  });
});

describe("pipelineStore: configuration changes", () => {
  it("drops a role_not_configured failure when the Model Matrix changes, keeps other failures", async () => {
    await open();
    StudioService.RunScenePipeline.mockRejectedValueOnce(appError("role_not_configured"));
    await act(async () => {
      await usePipelineStore.getState().generate();
    });
    expect(job().error?.code).toBe("role_not_configured");
    act(() => emit(EVENTS.configChanged, {}));
    expect(job()).toBeUndefined();

    StudioService.RunScenePipeline.mockRejectedValueOnce(appError("empty_response"));
    await act(async () => {
      await usePipelineStore.getState().generate();
    });
    act(() => emit(EVENTS.configChanged, {}));
    expect(job().error?.code).toBe("empty_response");
  });
});

describe("pipelineStore: events", () => {
  it("buffers events that arrive before the jobId and drops other jobs", async () => {
    await open();
    let resolveRun!: (id: string) => void;
    StudioService.RunScenePipeline.mockReturnValueOnce(
      new Promise<string>((r) => (resolveRun = r)),
    );
    let started!: Promise<boolean>;
    await act(async () => {
      started = usePipelineStore.getState().generate();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(job().status).toBe("starting");
    expect(job().jobId).toBeNull();

    stage("s1", "j2", "assembling");
    chunk("s1", "jOLD", "VECCHIO ");
    chunk("s1", "j2", "Ciao ");
    chunk("s1", "j2", "mondo");
    await act(async () => {
      resolveRun("j2");
      await started;
    });
    await frame();
    expect(job().jobId).toBe("j2");
    expect(job().status).toBe("running");
    expect(job().stage).toBe("assembling");
    expect(job().proposal).toBe("Ciao mondo");
    expect(job().firstChunkAt).not.toBeNull();
  });

  it("filters by sceneId and jobId", async () => {
    await open();
    await start("j1");
    chunk("s1", "j1", "uno ");
    chunk("s1", "altro", "NO");
    chunk("s9", "j1", "NO");
    stage("s1", "altro", "completed");
    errorEvent("s1", "altro", "auth");
    await frame();
    expect(job().proposal).toBe("uno ");
    expect(job().status).toBe("running");
    expect(job("s9")).toBeUndefined();
    expect(StudioService.GetJob).not.toHaveBeenCalled();
  });

  it("accumulates chunks outside React and updates the store once per frame", async () => {
    await open();
    await start();
    const seen: string[] = [];
    const unsub = usePipelineStore.subscribe((s) => seen.push(s.byScene.s1?.proposal ?? ""));
    chunk("s1", "j1", "a");
    chunk("s1", "j1", "b");
    chunk("s1", "j1", "c", "pensiero ");
    // Nothing reaches the store before the animation frame (apart from the first-chunk stamp).
    expect(job().proposal).toBe("");
    await frame();
    expect(job().proposal).toBe("abc");
    expect(job().reasoning).toBe("pensiero ");
    expect(seen.filter((p) => p === "abc")).toHaveLength(1);
    chunk("s1", "j1", "d");
    await frame();
    expect(job().proposal).toBe("abcd");
    unsub();
  });

  it("tracks the stage", async () => {
    await open();
    await start();
    stage("s1", "j1", "assembling");
    expect(job().stage).toBe("assembling");
    stage("s1", "j1", "writing");
    expect(job().stage).toBe("writing");
  });
});

describe("pipelineStore: completion", () => {
  it("loads the job and the revision: the authoritative text replaces the streamed one", async () => {
    await open();
    await start();
    chunk("s1", "j1", "testo in streaming");
    StudioService.GetJob.mockResolvedValue(jobInfo({ truncated: true }));
    ProjectService.GetRevision.mockResolvedValue({
      id: "rev1",
      sceneId: "s1",
      contentMd: "Testo **autorevole**",
      modelUsed: "gemma",
    });
    stage("s1", "j1", "completed");
    await settle();
    expect(StudioService.GetJob).toHaveBeenCalledWith("j1");
    expect(ProjectService.GetRevision).toHaveBeenCalledWith("rev1");
    expect(job()).toMatchObject({
      status: "completed",
      proposal: "Testo **autorevole**",
      snapshotRevisionId: "snap1",
      revisionId: "rev1",
      truncated: true,
      model: "gemma",
    });
    // The pending frame must not bring the streamed text back.
    await frame();
    expect(job().proposal).toBe("Testo **autorevole**");
  });

  it("a failed job found by GetJob shows its error code", async () => {
    await open();
    await start();
    StudioService.GetJob.mockResolvedValue(
      jobInfo({ status: "failed", errorCode: "empty_response", revisionId: "" }),
    );
    stage("s1", "j1", "completed");
    await settle();
    expect(job().status).toBe("failed");
    expect(job().error?.code).toBe("empty_response");
  });

  it("an unreadable revision fails the job with the binding error", async () => {
    await open();
    await start();
    StudioService.GetJob.mockResolvedValue(jobInfo());
    ProjectService.GetRevision.mockRejectedValue(appError("not_found"));
    stage("s1", "j1", "completed");
    await settle();
    expect(job().status).toBe("failed");
    expect(job().error?.code).toBe("not_found");
  });
});

async function completed(text = "Proposta") {
  await open();
  await start();
  StudioService.GetJob.mockResolvedValue(jobInfo());
  ProjectService.GetRevision.mockResolvedValue({
    id: "rev1",
    sceneId: "s1",
    contentMd: text,
    modelUsed: "gemma",
  });
  stage("s1", "j1", "completed");
  await settle();
  expect(job().status).toBe("completed");
}

describe("pipelineStore: accept, reject", () => {
  it("accepts in block: AcceptMerge with the canonical text, then the editor takes the returned draft", async () => {
    await completed("Proposta AI");
    const before = useSceneStore.getState();
    expect(before.locked).toBe(true);
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Proposta AI", 9),
    });
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).toHaveBeenCalledWith("s1", "snap1", "CANON:Proposta AI");
    const s = useSceneStore.getState();
    expect(s.loadedContent).toBe("CANON:Proposta AI");
    expect(s.draftVersion).toBe(9);
    expect(s.node?.activeRevisionId).toBe("revH");
    expect(s.editorKey).toBe(before.editorKey + 1);
    expect(s.revisionsVersion).toBe(before.revisionsVersion + 1);
    expect(s.locked).toBe(false);
    expect(s.notice?.text).toMatch(/Proposta accettata/);
    expect(job()).toBeUndefined();
  });

  it("on stale_base keeps the proposal, reloads the scene and unlocks the editor", async () => {
    await completed("Proposta AI");
    StudioService.AcceptMerge.mockRejectedValue(appError("stale_base"));
    ProjectService.GetScene.mockResolvedValueOnce(sceneWithBeat("s1", "bozza cambiata altrove"));
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    await settle();
    expect(job()).toMatchObject({
      status: "completed",
      proposal: "Proposta AI",
      staleBase: true,
      accepting: false,
      actionError: STALE_BASE_TEXT,
    });
    expect(ProjectService.GetScene).toHaveBeenLastCalledWith("s1");
    expect(useSceneStore.getState().loadedContent).toBe("bozza cambiata altrove");
    expect(useSceneStore.getState().locked).toBe(false);
    // It cannot be accepted again.
    StudioService.AcceptMerge.mockClear();
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
  });

  it("shows another accept error and lets the author retry", async () => {
    await completed("Proposta AI");
    StudioService.AcceptMerge.mockRejectedValueOnce(appError("internal"));
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(job().status).toBe("completed");
    expect(job().actionError).toMatch(/Errore interno/);
    expect(useSceneStore.getState().locked).toBe(true);
  });

  it("discard returns to the draft and unlocks; the draft is untouched", async () => {
    await completed("Proposta AI");
    const key = useSceneStore.getState().editorKey;
    usePipelineStore.getState().discard("s1");
    expect(job()).toBeUndefined();
    expect(useSceneStore.getState().locked).toBe(false);
    expect(useSceneStore.getState().editorKey).toBe(key);
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
  });

  it("regenerates: a new job replaces the proposal", async () => {
    await completed("Proposta AI");
    StudioService.RunScenePipeline.mockResolvedValueOnce("j2");
    await act(async () => {
      await usePipelineStore.getState().generate();
    });
    expect(job()).toMatchObject({ jobId: "j2", status: "running", proposal: "" });
    // Late events of the first job are ignored.
    chunk("s1", "j1", "vecchio");
    await frame();
    expect(job().proposal).toBe("");
  });
});

describe("pipelineStore: stop and errors", () => {
  it("Stop calls CancelJob and follows the canceled error event", async () => {
    await open();
    await start();
    chunk("s1", "j1", "parziale");
    StudioService.GetJob.mockResolvedValue(
      jobInfo({ status: "running", stage: "writing", finishedAt: null }),
    );
    await act(async () => {
      await usePipelineStore.getState().stop("s1");
    });
    expect(StudioService.CancelJob).toHaveBeenCalledWith("j1");
    // The job is still running until the backend says otherwise.
    expect(job().stopping).toBe(true);
    errorEvent("s1", "j1", "canceled");
    expect(job()).toMatchObject({ status: "canceled", proposal: "", error: null });
    await settle();
    expect(useSceneStore.getState().locked).toBe(false);
    expect(CANCELED_TEXT).toMatch(/non aveva ancora scritto/);
  });

  it("Stop is confirmed by GetJob when the event does not arrive", async () => {
    await open();
    await start();
    StudioService.GetJob.mockResolvedValue(jobInfo({ status: "canceled", stage: "writing" }));
    await act(async () => {
      await usePipelineStore.getState().stop("s1");
    });
    expect(job().status).toBe("canceled");
  });

  it("a CancelJob failure is shown and the job keeps running", async () => {
    await open();
    await start();
    StudioService.CancelJob.mockRejectedValueOnce(appError("not_found"));
    await act(async () => {
      await usePipelineStore.getState().stop("s1");
    });
    expect(job().status).toBe("running");
    expect(job().stopping).toBe(false);
    expect(job().actionError).toMatch(/non trovato/);
  });

  it("Stop before the jobId is known cancels as soon as it arrives", async () => {
    await open();
    let resolveRun!: (id: string) => void;
    StudioService.RunScenePipeline.mockReturnValueOnce(
      new Promise<string>((r) => (resolveRun = r)),
    );
    let started!: Promise<boolean>;
    await act(async () => {
      started = usePipelineStore.getState().generate();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await usePipelineStore.getState().stop("s1");
    });
    expect(StudioService.CancelJob).not.toHaveBeenCalled();
    StudioService.GetJob.mockResolvedValue(jobInfo({ jobId: "j3", status: "canceled" }));
    await act(async () => {
      resolveRun("j3");
      await started;
    });
    await settle();
    expect(StudioService.CancelJob).toHaveBeenCalledWith("j3");
    expect(job().status).toBe("canceled");
  });

  it("an error event fails the job with its code and unlocks the editor", async () => {
    await open();
    await start();
    chunk("s1", "j1", "a metà");
    expect(useSceneStore.getState().locked).toBe(true);
    errorEvent("s1", "j1", "reasoning_exhausted");
    expect(job()).toMatchObject({ status: "failed", proposal: "" });
    expect(job().error?.code).toBe("reasoning_exhausted");
    await settle();
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("an unknown error code becomes internal", async () => {
    await open();
    await start();
    errorEvent("s1", "j1", "qualcosa_di_nuovo");
    expect(job().error?.code).toBe("internal");
  });
});

describe("pipelineStore: lock", () => {
  it("makes the editor read-only and suspends the autosave while the job runs", async () => {
    await open();
    const key = useSceneStore.getState().editorKey;
    await start();
    expect(useSceneStore.getState().locked).toBe(true);
    useSceneStore.getState().setContent("digitato durante il job", key);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    errorEvent("s1", "j1", "provider_unavailable");
    await settle();
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("the lock follows the open scene: another scene is free, coming back finds the job", async () => {
    await open("s1");
    await start("j1");
    chunk("s1", "j1", "primo ");
    await open("s2");
    expect(useSceneStore.getState().sceneId).toBe("s2");
    expect(useSceneStore.getState().locked).toBe(false);
    // The job of s1 goes on in the background.
    chunk("s1", "j1", "secondo");
    await frame();
    expect(job("s1").proposal).toBe("primo secondo");
    expect(job("s2")).toBeUndefined();

    await open("s1");
    expect(useSceneStore.getState().locked).toBe(true);
    expect(job("s1").status).toBe("running");
  });
});

describe("pipelineStore: project change", () => {
  it("reset drops every job; late events and answers are ignored", async () => {
    await open();
    let resolveRun!: (id: string) => void;
    StudioService.RunScenePipeline.mockReturnValueOnce(
      new Promise<string>((r) => (resolveRun = r)),
    );
    let started!: Promise<boolean>;
    await act(async () => {
      started = usePipelineStore.getState().generate();
      await vi.advanceTimersByTimeAsync(0);
    });
    chunk("s1", "j1", "x");
    usePipelineStore.getState().reset();
    expect(usePipelineStore.getState().byScene).toEqual({});
    expect(useSceneStore.getState().locked).toBe(false);
    await act(async () => {
      resolveRun("j1");
      await started;
    });
    chunk("s1", "j1", "tardivo");
    await frame();
    expect(usePipelineStore.getState().byScene).toEqual({});
  });
});

describe("pipelineStore: text typed around «Genera»", () => {
  it("locks the editor in the click itself and saves what the editor holds (debounce included)", async () => {
    await open("s1", "bozza");
    const key = useSceneStore.getState().editorKey;
    // Milkdown has not reported the last characters yet: only its source knows them.
    let editorText = "bozza + frase digitata";
    const unregister = registerEditorSource(key, () => editorText);
    let release!: () => void;
    ProjectService.SaveDraft.mockImplementation(
      (i: { sceneId: string; contentMd: string }) =>
        new Promise((resolve) => {
          release = () => resolve(draft(i.sceneId, i.contentMd, 5));
        }),
    );
    StudioService.RunScenePipeline.mockResolvedValueOnce("j1");

    let started!: Promise<boolean>;
    act(() => {
      started = usePipelineStore.getState().generate();
    });
    // Synchronously after the click, before any await: read-only already.
    expect(useSceneStore.getState().locked).toBe(true);
    expect(job().status).toBe("starting");

    // Keys typed while the save is in flight are dropped by the locked editor.
    editorText = "bozza + frase digitata + troppo tardi";
    useSceneStore.getState().setContent(editorText, key);

    await settle();
    await act(async () => {
      release();
      await started;
    });
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ contentMd: "bozza + frase digitata" }),
    );
    expect(StudioService.RunScenePipeline).toHaveBeenCalled();
    unregister();
  });

  it("a refused start unlocks the editor and gives back the previous proposal", async () => {
    await completed("Proposta precedente");
    // The beat was edited: the flush has something to save and fails.
    useSceneStore.getState().setBeat("Beat nuovo");
    ProjectService.UpdateNode.mockRejectedValue(appError("internal"));
    expect(await start("j2")).toBe(false);
    expect(StudioService.RunScenePipeline).toHaveBeenCalledTimes(1);
    expect(job()).toMatchObject({ status: "completed", proposal: "Proposta precedente" });
  });

  it("does not replace unsaved editor text when accepting, unless the author confirms", async () => {
    await completed("Proposta AI");
    const key = useSceneStore.getState().editorKey;
    const unregister = registerEditorSource(key, () => "bozza con testo non salvato");
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Proposta AI", 9),
    });

    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).not.toHaveBeenCalled();
    expect(job()).toMatchObject({ status: "completed", confirmOverwrite: true });
    expect(job().actionError).toMatch(/non salvate/);

    act(() => usePipelineStore.getState().cancelOverwrite("s1"));
    expect(job()).toMatchObject({ confirmOverwrite: false, actionError: null });

    await act(async () => {
      await usePipelineStore.getState().accept("s1", { overwriteLocal: true });
    });
    expect(StudioService.AcceptMerge).toHaveBeenCalledTimes(1);
    expect(job()).toBeUndefined();
    unregister();
  });

  it("accepts without asking when the editor matches the saved text", async () => {
    await completed("Proposta AI");
    const unregister = registerEditorSource(useSceneStore.getState().editorKey, () => "bozza");
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Proposta AI", 9),
    });
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).toHaveBeenCalledTimes(1);
    unregister();
  });
});

describe("pipelineStore: paragraphs of the proposal", () => {
  it("repairs single newlines between prose lines, in the view and in the accepted text", async () => {
    await completed("Prima riga.\nSeconda riga.\n- voce\n- altra");
    expect(job().proposal).toBe("Prima riga.\n\nSeconda riga.\n- voce\n- altra");
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "x", 9),
    });
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).toHaveBeenCalledWith(
      "s1",
      "snap1",
      "CANON:Prima riga.\n\nSeconda riga.\n- voce\n- altra",
    );
  });

  it("a proposal that already has paragraphs is left alone", async () => {
    await completed("Uno.\nDue.\n\nTre.");
    expect(job().proposal).toBe("Uno.\nDue.\n\nTre.");
  });
});

describe("pipelineStore: revisions list of the Inspector", () => {
  const version = () => useSceneStore.getState().revisionsVersion;

  it("reloads when the job reaches writing (snapshot taken) and when it completes", async () => {
    await open();
    await start();
    const v0 = version();
    stage("s1", "j1", "assembling");
    expect(version()).toBe(v0);
    stage("s1", "j1", "writing");
    expect(version()).toBe(v0 + 1);
    StudioService.GetJob.mockResolvedValue(jobInfo());
    ProjectService.GetRevision.mockResolvedValue({ contentMd: "t", modelUsed: "m" });
    stage("s1", "j1", "completed");
    await settle();
    expect(version()).toBe(v0 + 2);
  });

  it("reloads at the end of a canceled or failed job too", async () => {
    await open();
    await start();
    const v0 = version();
    errorEvent("s1", "j1", "canceled");
    expect(job().status).toBe("canceled");
    expect(version()).toBe(v0 + 1);

    await start("j2");
    const v1 = version();
    errorEvent("s1", "j2", "provider_unavailable");
    expect(job().status).toBe("failed");
    expect(version()).toBe(v1 + 1);
  });

  it("does not touch the list of another scene", async () => {
    await open("s1");
    await start();
    await open("s2");
    const v = version();
    stage("s1", "j1", "writing");
    expect(version()).toBe(v);
  });
});

describe("pipelineStore: partial proposal (ADR 0015)", () => {
  const partialInfo = (over: Record<string, unknown> = {}) =>
    jobInfo({ status: "canceled", stage: "writing", partial: true, revisionId: "revP", ...over });

  async function runningWithChunk() {
    await open();
    await start();
    chunk("s1", "j1", "streamed");
    await frame();
  }

  it("a canceled job with a partial revision becomes a partial proposal", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockResolvedValue({
      id: "revP",
      sceneId: "s1",
      contentMd: "Testo parziale",
      modelUsed: "gemma",
    });
    errorEvent("s1", "j1", "canceled");
    await settle();
    expect(StudioService.GetJob).toHaveBeenCalledWith("j1");
    expect(ProjectService.GetRevision).toHaveBeenCalledWith("revP");
    expect(job()).toMatchObject({
      status: "completed",
      partial: true,
      proposal: "Testo parziale",
      revisionId: "revP",
      snapshotRevisionId: "snap1",
      error: null,
    });
    // Like a complete proposal: the draft stays with the author until the decision.
    expect(useSceneStore.getState().locked).toBe(true);
  });

  it("is reached through GetJob when the cancel event never arrives (no second read of the job)", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockResolvedValue({
      id: "revP",
      contentMd: "Testo parziale",
      modelUsed: "gemma",
    });
    await act(async () => {
      await usePipelineStore.getState().stop("s1");
    });
    await settle();
    expect(job()).toMatchObject({ status: "completed", partial: true });
    expect(StudioService.GetJob).toHaveBeenCalledTimes(1);
  });

  it("keeps the editor locked while the partial is being read, never unlocking in between", async () => {
    await runningWithChunk();
    const lockLog: boolean[] = [];
    const unsub = useSceneStore.subscribe((s) => lockLog.push(s.locked));
    let release: (v: unknown) => void = () => {};
    StudioService.GetJob.mockReturnValue(new Promise((r) => (release = r)));
    ProjectService.GetRevision.mockResolvedValue({
      id: "revP",
      contentMd: "Testo parziale",
      modelUsed: "gemma",
    });
    errorEvent("s1", "j1", "canceled");
    await settle();
    expect(job().status).toBe("canceled");
    expect(useSceneStore.getState().locked).toBe(true);
    release(partialInfo());
    await settle();
    unsub();
    expect(job()).toMatchObject({ status: "completed", partial: true });
    expect(useSceneStore.getState().locked).toBe(true);
    expect(lockLog).not.toContain(false);
  });

  it("unlocks when no partial text was kept", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo({ partial: false, revisionId: "" }));
    errorEvent("s1", "j1", "canceled");
    await settle();
    expect(job().status).toBe("canceled");
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("accepts the partial proposal with the same AcceptMerge", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockResolvedValue({
      id: "revP",
      contentMd: "Testo parziale",
      modelUsed: "gemma",
    });
    errorEvent("s1", "j1", "canceled");
    await settle();
    StudioService.AcceptMerge.mockResolvedValue({
      revision: { id: "revH" },
      draft: draft("s1", "CANON:Testo parziale", 9),
    });
    await act(async () => {
      await usePipelineStore.getState().accept("s1");
    });
    expect(StudioService.AcceptMerge).toHaveBeenCalledWith("s1", "snap1", "CANON:Testo parziale");
    expect(job()).toBeUndefined();
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("discarding it frees the draft and keeps nothing on screen", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockResolvedValue({ id: "revP", contentMd: "x", modelUsed: "" });
    errorEvent("s1", "j1", "canceled");
    await settle();
    act(() => usePipelineStore.getState().discard("s1"));
    expect(job()).toBeUndefined();
    expect(useSceneStore.getState().locked).toBe(false);
  });

  it("a cancel before any text stays canceled and does not read a revision", async () => {
    await open();
    await start();
    StudioService.GetJob.mockResolvedValue(partialInfo({ partial: false, revisionId: "" }));
    errorEvent("s1", "j1", "canceled");
    await settle();
    expect(ProjectService.GetRevision).not.toHaveBeenCalled();
    expect(job()).toMatchObject({ status: "canceled", partial: false, actionError: null });
  });

  it("tells the author when the partial text cannot be read", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockRejectedValue(appError("internal"));
    errorEvent("s1", "j1", "canceled");
    await settle();
    expect(job()).toMatchObject({ status: "canceled", actionError: PARTIAL_READ_FAILED_TEXT });
  });

  it("a stream that fails mid-way keeps its error and offers the partial text", async () => {
    await runningWithChunk();
    StudioService.GetJob.mockResolvedValue(
      partialInfo({ status: "failed", errorCode: "provider_unavailable" }),
    );
    ProjectService.GetRevision.mockResolvedValue({ id: "revP", contentMd: "Metà", modelUsed: "" });
    errorEvent("s1", "j1", "provider_unavailable");
    await settle();
    expect(job()).toMatchObject({
      status: "completed",
      partial: true,
      proposal: "Metà",
      error: { code: "provider_unavailable" },
    });
  });

  it("a failed job without partial text stays failed, even if reading the job fails", async () => {
    await open();
    await start();
    StudioService.GetJob.mockRejectedValue(appError("internal"));
    errorEvent("s1", "j1", "provider_unavailable");
    await settle();
    expect(job()).toMatchObject({ status: "failed", actionError: null });
  });

  it("drops a late partial answer after the project changed", async () => {
    await runningWithChunk();
    let resolveRev!: (v: unknown) => void;
    StudioService.GetJob.mockResolvedValue(partialInfo());
    ProjectService.GetRevision.mockReturnValue(new Promise((r) => (resolveRev = r)));
    errorEvent("s1", "j1", "canceled");
    await settle();
    usePipelineStore.getState().reset();
    resolveRev({ id: "revP", contentMd: "tardi", modelUsed: "" });
    await settle();
    expect(job()).toBeUndefined();
  });

  it("restore brings back the partial proposal of a canceled job while its snapshot is active", async () => {
    useTreeStore.setState({
      tree: [],
    });
    ProjectService.GetTree.mockResolvedValue([
      { ...node({ id: "s1", activeRevisionId: "snap1" }), children: [] },
    ]);
    StudioService.ListJobs.mockResolvedValue([partialInfo()]);
    ProjectService.GetRevision.mockResolvedValue({
      id: "revP",
      contentMd: "Testo parziale",
      modelUsed: "gemma",
    });
    await act(async () => {
      await usePipelineStore.getState().restore();
    });
    expect(job()).toMatchObject({ status: "completed", partial: true, proposal: "Testo parziale" });
  });

  it("restore ignores a canceled job without partial text or whose snapshot was replaced", async () => {
    ProjectService.GetTree.mockResolvedValue([
      { ...node({ id: "s1", activeRevisionId: "other" }), children: [] },
    ]);
    StudioService.ListJobs.mockResolvedValue([partialInfo()]);
    await act(async () => {
      await usePipelineStore.getState().restore();
    });
    expect(job()).toBeUndefined();

    StudioService.ListJobs.mockResolvedValue([partialInfo({ partial: false, revisionId: "" })]);
    await act(async () => {
      await usePipelineStore.getState().restore();
    });
    expect(job()).toBeUndefined();
  });
});

describe("pipelineStore: Reviewer and Auto-Refine (M5)", () => {
  async function startMode(mode: PipelineMode, jobId = "j1") {
    StudioService.RunScenePipeline.mockResolvedValueOnce(jobId);
    await act(async () => {
      await usePipelineStore.getState().generate(mode);
    });
  }

  it("starts the mode it is asked for and keeps it for «Rigenera»", async () => {
    await open();
    await startMode(PipelineMode.ModeWriterReview);
    expect(StudioService.RunScenePipeline).toHaveBeenCalledWith("s1", "writer_review");
    expect(job()).toMatchObject({ mode: "writer_review", status: "running" });
  });

  it("follows the iteration of the stage events", async () => {
    await open();
    await startMode(PipelineMode.ModeAutoRefine);
    await act(async () => {
      stage("s1", "j1", "writing");
      stage("s1", "j1", "reviewing", 0);
    });
    expect(job()).toMatchObject({ stage: "reviewing", iteration: 0 });
    await act(async () => {
      stage("s1", "j1", "refining", 1);
    });
    expect(job()).toMatchObject({ stage: "refining", iteration: 1 });
  });

  it("starts the proposal again at a refine pass: the chunks are the text of the rewrite", async () => {
    await open();
    await startMode(PipelineMode.ModeAutoRefine);
    await act(async () => {
      stage("s1", "j1", "writing");
      chunk("s1", "j1", "Prima stesura.");
    });
    await frame();
    expect(job().proposal).toBe("Prima stesura.");
    await act(async () => {
      stage("s1", "j1", "reviewing", 0);
      stage("s1", "j1", "refining", 1);
    });
    await frame();
    expect(job().proposal).toBe("");
    await act(async () => {
      chunk("s1", "j1", "Seconda ");
      chunk("s1", "j1", "stesura.");
    });
    await frame();
    expect(job().proposal).toBe("Seconda stesura.");
  });

  it("ignores chunks while the Reviewer works", async () => {
    await open();
    await startMode(PipelineMode.ModeWriterReview);
    await act(async () => {
      stage("s1", "j1", "writing");
      chunk("s1", "j1", "Testo.");
      stage("s1", "j1", "reviewing", 0);
      chunk("s1", "j1", " rumore");
    });
    await frame();
    expect(job().proposal).toBe("Testo.");
  });

  it("routes the report of its own job to the reviewer store, dropping other jobs and scenes", async () => {
    await open();
    await useReviewerStore.getState().load("s1");
    await startMode(PipelineMode.ModeWriterReview);
    await act(async () => {
      reportEvent("s1", "OTHER");
      reportEvent("s2", "j1");
    });
    expect(useReviewerStore.getState().items).toHaveLength(0);
    await act(async () => {
      reportEvent("s1", "j1", "revW");
    });
    expect(useReviewerStore.getState().items).toMatchObject([
      { revisionId: "revW", score: 5, jobId: "j1" },
    ]);
  });

  it("buffers a report that arrives before the jobId is known", async () => {
    await open();
    await useReviewerStore.getState().load("s1");
    let resolveRun: (id: string) => void = () => undefined;
    StudioService.RunScenePipeline.mockReturnValueOnce(
      new Promise<string>((r) => {
        resolveRun = r;
      }),
    );
    let started: Promise<boolean> = Promise.resolve(false);
    await act(async () => {
      started = usePipelineStore.getState().generate(PipelineMode.ModeWriterReview);
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      reportEvent("s1", "j1");
      resolveRun("j1");
      await started;
    });
    expect(useReviewerStore.getState().items).toHaveLength(1);
  });

  it("refreshes the tree when the backend moves the status of the scene", async () => {
    await open();
    await startMode(PipelineMode.ModeWriterReview);
    ProjectService.GetTree.mockClear();
    await act(async () => {
      stage("s1", "j1", "reviewing", 0);
    });
    expect(ProjectService.GetTree).toHaveBeenCalled();
  });

  it("at completion reloads the stored reports and shows the last revision", async () => {
    await open();
    await useReviewerStore.getState().load("s1");
    await startMode(PipelineMode.ModeWriterReview);
    StudioService.GetJob.mockResolvedValue(
      jobInfo({ mode: "writer_review", iteration: 0, revisionId: "revW" }),
    );
    ProjectService.GetRevision.mockResolvedValue({
      id: "revW",
      contentMd: "Testo",
      modelUsed: "m",
    });
    StudioService.ListRevisionReviews.mockClear();
    await act(async () => {
      stage("s1", "j1", "completed", 0);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(job()).toMatchObject({ status: "completed", revisionId: "revW", proposal: "Testo" });
    expect(StudioService.ListRevisionReviews).toHaveBeenCalledWith("s1");
  });

  it("a review that fails after the Writer keeps the Writer text as a proposal, with the error", async () => {
    await open();
    await startMode(PipelineMode.ModeWriterReview);
    StudioService.GetJob.mockResolvedValue(
      jobInfo({
        mode: "writer_review",
        status: JobStatus.JobFailed,
        errorCode: "review_invalid_json",
        revisionId: "revW",
        partial: false,
      }),
    );
    ProjectService.GetRevision.mockResolvedValue({
      id: "revW",
      contentMd: "Testo",
      modelUsed: "m",
    });
    await act(async () => {
      errorEvent("s1", "j1", "review_invalid_json");
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(job()).toMatchObject({
      status: "completed",
      partial: false,
      proposal: "Testo",
      revisionId: "revW",
      error: { code: "review_invalid_json" },
    });
    expect(useSceneStore.getState().locked).toBe(true);
  });

  it("restore rebuilds mode and iteration of a running job and skips the Summarizer jobs", async () => {
    StudioService.ListJobs.mockResolvedValue([
      jobInfo({
        jobId: "sum",
        mode: "summarize",
        status: JobStatus.JobRunning,
        stage: "assembling",
        snapshotRevisionId: "",
        revisionId: "rH",
      }),
      jobInfo({
        jobId: "j7",
        sceneId: "s2",
        mode: "auto_refine",
        status: JobStatus.JobRunning,
        stage: "refining",
        iteration: 2,
        revisionId: "",
      }),
    ]);
    StudioService.GetJob.mockResolvedValue(
      jobInfo({ jobId: "j7", sceneId: "s2", status: JobStatus.JobRunning, revisionId: "" }),
    );
    await act(async () => {
      await usePipelineStore.getState().restore();
    });
    expect(job("s1")).toBeUndefined();
    expect(job("s2")).toMatchObject({ mode: "auto_refine", iteration: 2, status: "running" });
  });
});
