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
} from "../test/backend";
import {
  BEAT_MISSING_TEXT,
  CANCELED_TEXT,
  STALE_BASE_TEXT,
  startPipelineListeners,
  usePipelineStore,
} from "./pipelineStore";
import { registerEditorSource, useSceneStore } from "./sceneStore";
import { useStatsStore } from "./statsStore";
import { useTreeStore } from "./treeStore";

const stage = (sceneId: string, jobId: string, s: string) =>
  emit(EVENTS.pipelineStage, { jobId, sceneId, stage: s, iteration: 0 });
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
    expect(listenerCount(EVENTS.pipelineError)).toBe(1);
    expect(listenerCount(EVENTS.configChanged)).toBe(1);
    off();
    expect(listenerCount(EVENTS.pipelineStage)).toBe(0);
    expect(listenerCount(EVENTS.writerChunk)).toBe(0);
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
    expect(useSceneStore.getState().locked).toBe(false);
    expect(CANCELED_TEXT).toMatch(/nessuna proposta salvata/);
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
