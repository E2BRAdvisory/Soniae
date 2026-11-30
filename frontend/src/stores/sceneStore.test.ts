import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import {
  ProjectService,
  StudioService,
  appError,
  draft,
  node,
  resetBackend,
  scene,
} from "../test/backend";
import { SceneStatus } from "../lib/backend";
import { useSummaryStore } from "./summaryStore";
import { AUTOSAVE_DELAY_MS, registerEditorSource, useSceneStore } from "./sceneStore";
import { useTreeStore } from "./treeStore";

const store = () => useSceneStore.getState();

/** Opens scene "s1" with the given stored text and mounts it as the editor would. */
async function openReady(content = "uno", version = 1) {
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", content, version));
  await store().openScene("s1");
  store().setBaseline(content, store().editorKey);
  return store().editorKey;
}

/** A SaveDraft whose answer the test controls. */
function deferredSave() {
  let resolve!: (version: number) => void;
  let reject!: (e: unknown) => void;
  ProjectService.SaveDraft.mockImplementationOnce(
    (input: { sceneId: string; contentMd: string }) =>
      new Promise((res, rej) => {
        resolve = (v) => res(draft(input.sceneId, input.contentMd, v));
        reject = rej;
      }),
  );
  return { resolve: (v: number) => resolve(v), reject: (e: unknown) => reject(e) };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetBackend();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useSummaryStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string; expectedVersion: number }) =>
      draft(i.sceneId, i.contentMd, i.expectedVersion + 1),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

describe("loading", () => {
  it("loads the scene and keeps its draft version", async () => {
    await openReady("ciao", 4);
    expect(store().loadStatus).toBe("ready");
    expect(store().loadedContent).toBe("ciao");
    expect(store().draftVersion).toBe(4);
    expect(store().saveStatus).toBe("saved");
  });

  it("shows an Italian message when GetScene fails", async () => {
    ProjectService.GetScene.mockRejectedValueOnce(appError("not_found"));
    expect(await store().openScene("s1")).toBe(false);
    expect(store().loadStatus).toBe("error");
    expect(store().loadError).toMatch(/non trovato/i);
  });
});

describe("autosave", () => {
  it("saves 3 s after the last edit, with the loaded draftVersion", async () => {
    const key = await openReady("uno", 7);
    store().setContent("uno due", key);
    expect(store().saveStatus).toBe("dirty");

    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS - 1);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith({
      sceneId: "s1",
      contentMd: "uno due",
      expectedVersion: 7,
    });
    expect(store().saveStatus).toBe("saved");
    expect(store().draftVersion).toBe(8);
  });

  it("restarts the 3 s window on every keystroke", async () => {
    const key = await openReady();
    store().setContent("a", key);
    await vi.advanceTimersByTimeAsync(2000);
    store().setContent("ab", key);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(ProjectService.SaveDraft.mock.calls[0][0].contentMd).toBe("ab");
  });

  it("does not save when the text is identical to the loaded one", async () => {
    const key = await openReady("uno");
    store().setContent("uno due", key);
    store().setContent("uno", key); // typed back to the original
    expect(store().saveStatus).toBe("saved");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
  });

  it("treats the canonical form of the loaded text as unchanged", async () => {
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "Ciao  \n\n\nmondo"));
    await store().openScene("s1");
    const key = store().editorKey;
    store().setBaseline("Ciao\n\nmondo\n", key);
    store().setContent("Ciao\n\nmondo\n", key);
    expect(await store().flush()).toBe(true);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
  });

  it("ignores edits coming from a stale editor", async () => {
    const key = await openReady();
    store().setContent("zzz", key - 1);
    expect(store().saveStatus).toBe("saved");
  });

  it("keeps one save in flight and sends the latest text after it", async () => {
    const key = await openReady("a", 1);
    const first = deferredSave();
    store().setContent("ab", key);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    expect(store().saveStatus).toBe("saving");

    // Typing continues while the first save is in flight, even past 3 s.
    store().setContent("abc", key);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    store().setContent("abcd", key);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);

    // The inactivity window elapsed while the first save ran: the queued text
    // goes out as soon as it finishes.
    first.resolve(2);
    await vi.advanceTimersByTimeAsync(0);

    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(2);
    expect(ProjectService.SaveDraft.mock.calls[1][0]).toEqual({
      sceneId: "s1",
      contentMd: "abcd",
      expectedVersion: 2,
    });
    expect(store().saveStatus).toBe("saved");
  });

  it("shows an error and keeps the text when saving fails, then retries", async () => {
    const key = await openReady();
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("internal"));
    store().setContent("nuovo", key);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(store().saveStatus).toBe("error");
    expect(store().saveError).toBeTruthy();

    expect(await store().flush()).toBe(true);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(2);
    expect(store().saveStatus).toBe("saved");
  });

  it("refreshes the tree after a save, so word counts follow", async () => {
    const key = await openReady();
    store().setContent("x", key);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(ProjectService.GetTree).toHaveBeenCalled();
  });
});

describe("savedAt", () => {
  it("is null on load, set by a successful save, not by a failed one", async () => {
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
    const key = await openReady("uno");
    expect(store().savedAt).toBeNull();

    store().setContent("uno due", key);
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("internal"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(store().saveStatus).toBe("error");
    expect(store().savedAt).toBeNull();

    vi.setSystemTime(new Date("2026-11-30T10:01:00Z"));
    await store().flush();
    expect(store().saveStatus).toBe("saved");
    expect(store().savedAt).toBe(Date.parse("2026-11-30T10:01:00Z"));
  });

  it("does not leak into the next scene or project", async () => {
    const key = await openReady("uno");
    store().setContent("uno due", key);
    await store().flush();
    expect(store().savedAt).not.toBeNull();
    ProjectService.GetScene.mockResolvedValueOnce(scene("s2", "altro", 1));
    await store().openScene("s2");
    expect(store().savedAt).toBeNull();
    store().reset();
    expect(store().savedAt).toBeNull();
  });
});

describe("flush", () => {
  it("saves immediately and cancels the pending timer", async () => {
    const key = await openReady();
    store().setContent("subito", key);
    expect(await store().flush()).toBe(true);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
  });

  it("pulls the latest text from the editor, which reports changes with a delay", async () => {
    const key = await openReady("uno");
    const off = registerEditorSource(key, () => "uno più testo");
    expect(await store().flush()).toBe(true);
    expect(ProjectService.SaveDraft.mock.calls[0][0].contentMd).toBe("uno più testo");
    off();
  });

  it("waits for the save in flight and then saves what was typed meanwhile", async () => {
    const key = await openReady("a");
    const first = deferredSave();
    store().setContent("ab", key);
    const f1 = store().flush();
    await vi.advanceTimersByTimeAsync(0);
    store().setContent("abc", key);
    const f2 = store().flush();
    first.resolve(2);
    expect(await f1).toBe(true);
    expect(await f2).toBe(true);
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(2);
    expect(ProjectService.SaveDraft.mock.calls[1][0].contentMd).toBe("abc");
  });

  it("flushes the current scene before switching and never loses the text", async () => {
    const key = await openReady("uno");
    store().setContent("uno modificato", key);
    ProjectService.GetScene.mockResolvedValueOnce(scene("s2", "due"));
    expect(await store().openScene("s2")).toBe(true);
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith({
      sceneId: "s1",
      contentMd: "uno modificato",
      expectedVersion: 1,
    });
    expect(store().sceneId).toBe("s2");
    expect(store().loadedContent).toBe("due");
  });

  it("stays on the scene when the flush before switching fails", async () => {
    const key = await openReady("uno");
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("internal"));
    store().setContent("uno bis", key);
    expect(await store().openScene("s2")).toBe(false);
    expect(store().sceneId).toBe("s1");
    expect(ProjectService.GetScene).toHaveBeenCalledTimes(1); // only s1
    expect(store().notice?.kind).toBe("error");
  });

  it("does not let a late answer of the old scene touch the new one", async () => {
    const key = await openReady("uno");
    const slow = deferredSave();
    store().setContent("uno x", key);
    void store().flush();
    await vi.advanceTimersByTimeAsync(0);
    store().reset(); // project closed meanwhile
    ProjectService.GetScene.mockResolvedValueOnce(scene("s9", "nove", 3));
    await store().openScene("s9");
    slow.resolve(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(store().sceneId).toBe("s9");
    expect(store().draftVersion).toBe(3);
    expect(store().saveStatus).toBe("saved");
  });
});

describe("draft_conflict", () => {
  async function conflict() {
    const key = await openReady("base", 1);
    store().setContent("base locale", key);
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("draft_conflict"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "base remota", 5));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    return key;
  }

  it("keeps the local text, reloads the stored draft and asks the author", async () => {
    await conflict();
    expect(store().saveStatus).toBe("error");
    expect(store().conflict).toMatchObject({
      localContent: "base locale",
      resolution: "pending",
    });
    expect(store().conflict?.remote.contentMd).toBe("base remota");
    // The editor was not rebuilt: the author's text is still there.
    expect(store().loadedContent).toBe("base");
    expect(store().editorKey).toBeGreaterThan(0);
    expect(await store().flush()).toBe(false);
  });

  it("«Mantieni il mio testo» saves the local text on the new version", async () => {
    await conflict();
    await store().resolveConflict("local");
    expect(ProjectService.SaveDraft).toHaveBeenLastCalledWith({
      sceneId: "s1",
      contentMd: "base locale",
      expectedVersion: 5,
    });
    expect(store().conflict).toBeNull();
    expect(store().saveStatus).toBe("saved");
    expect(store().draftVersion).toBe(6);
  });

  it("«Usa la versione salvata» loads it and leaves the local text copyable", async () => {
    const key = await conflict();
    await store().resolveConflict("remote");
    expect(store().loadedContent).toBe("base remota");
    expect(store().draftVersion).toBe(5);
    expect(store().editorKey).toBe(key + 1);
    expect(store().conflict).toMatchObject({ resolution: "remote", localContent: "base locale" });
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1); // nothing saved over it
    store().dismissConflict();
    expect(store().conflict).toBeNull();
  });

  it("adopts the new version silently when the stored text is the same", async () => {
    const key = await openReady("base", 1);
    store().setContent("uguale", key);
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("draft_conflict"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "uguale", 2));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_DELAY_MS);
    expect(store().conflict).toBeNull();
    expect(store().saveStatus).toBe("saved");
    expect(store().draftVersion).toBe(2);
  });

  it("does not switch scene while a conflict is pending", async () => {
    await conflict();
    expect(await store().openScene("s2")).toBe(false);
    expect(store().sceneId).toBe("s1");
    expect(store().conflict).not.toBeNull();
  });
});

describe("saveVersion", () => {
  it("flushes the draft, then snapshots and confirms", async () => {
    const key = await openReady("uno");
    store().setContent("uno due", key);
    ProjectService.SnapshotScene.mockResolvedValueOnce({ versionNum: 3 });
    await store().saveVersion();
    const saveOrder = ProjectService.SaveDraft.mock.invocationCallOrder[0];
    const snapOrder = ProjectService.SnapshotScene.mock.invocationCallOrder[0];
    expect(saveOrder).toBeLessThan(snapOrder);
    expect(ProjectService.SnapshotScene).toHaveBeenCalledWith("s1");
    expect(store().notice).toMatchObject({ kind: "success", text: "Versione 3 salvata." });
  });

  it("reports a failed snapshot", async () => {
    await openReady();
    ProjectService.SnapshotScene.mockRejectedValueOnce(appError("no_project_open"));
    await store().saveVersion();
    expect(store().notice?.kind).toBe("error");
  });

  it("does not snapshot when the draft cannot be saved", async () => {
    const key = await openReady();
    ProjectService.SaveDraft.mockRejectedValueOnce(appError("internal"));
    store().setContent("x", key);
    await store().saveVersion();
    expect(ProjectService.SnapshotScene).not.toHaveBeenCalled();
    expect(store().notice?.kind).toBe("error");
  });
});

describe("reset", () => {
  it("drops the scene and the pending timer without saving", async () => {
    const key = await openReady();
    store().setContent("perso", key);
    store().reset();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    expect(store().sceneId).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("reset", () => {
  it("a save of the old project that never answers does not block the next flush", async () => {
    const key = await openReady("uno");
    store().setContent("uno due", key);
    ProjectService.SaveDraft.mockImplementationOnce(() => new Promise(() => undefined));
    void store().flush(); // hangs: the backend never answers

    store().reset();
    const key2 = await openReady("altro");
    store().setContent("altro testo", key2);
    expect(await store().flush()).toBe(true);
    expect(ProjectService.SaveDraft).toHaveBeenLastCalledWith(
      expect.objectContaining({ contentMd: "altro testo" }),
    );
  });
});

describe("bumpRevisions", () => {
  it("only reloads the list of the open scene", async () => {
    await openReady("uno");
    const v = store().revisionsVersion;
    store().bumpRevisions("s9");
    expect(store().revisionsVersion).toBe(v);
    store().bumpRevisions("s1");
    expect(store().revisionsVersion).toBe(v + 1);
  });
});

describe("approve (ADR 0016)", () => {
  const approved = (activeRevisionId = "rA") =>
    node({ id: "s1", status: SceneStatus.StatusApproved, activeRevisionId, summary: "" });

  it("saves the draft, calls ApproveScene on the active revision and follows the summary job", async () => {
    ProjectService.GetScene.mockResolvedValueOnce({
      ...scene("s1", "uno", 1),
      node: node({ id: "s1", activeRevisionId: "r0" }),
    });
    await store().openScene("s1");
    const key = store().editorKey;
    store().setBaseline("uno", key);
    store().setContent("uno due", key);
    StudioService.ApproveScene.mockResolvedValue({
      node: approved("rNew"),
      revision: { id: "rNew" },
      summaryJobId: "sj1",
    });
    StudioService.GetJob.mockResolvedValue({ jobId: "sj1", sceneId: "s1", status: "running" });

    expect(await store().approve()).toBe(true);

    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      StudioService.ApproveScene.mock.invocationCallOrder[0],
    );
    expect(StudioService.ApproveScene).toHaveBeenCalledWith("s1", "r0");
    expect(store().node).toMatchObject({ status: "approved", activeRevisionId: "rNew" });
    expect(store().approving).toBe(false);
    expect(useSummaryStore.getState().byScene.s1).toMatchObject({
      jobId: "sj1",
      status: "running",
    });
  });

  it("setStatus(approved) is ApproveScene, never UpdateNode", async () => {
    await openReady("uno");
    StudioService.ApproveScene.mockResolvedValue({
      node: approved(),
      revision: { id: "rA" },
      summaryJobId: "sj1",
    });
    StudioService.GetJob.mockResolvedValue({ jobId: "sj1", sceneId: "s1", status: "running" });
    expect(await store().setStatus(SceneStatus.StatusApproved)).toBe(true);
    expect(StudioService.ApproveScene).toHaveBeenCalledWith("s1", "");
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
  });

  it("does not approve when the draft cannot be saved", async () => {
    const key = await openReady("uno");
    store().setContent("uno due", key);
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    expect(await store().approve()).toBe(false);
    expect(StudioService.ApproveScene).not.toHaveBeenCalled();
    expect(store().metaError).toMatch(/non è stata approvata/);
  });

  it("scene_busy is shown in Italian and nothing changes", async () => {
    await openReady("uno");
    StudioService.ApproveScene.mockRejectedValue(appError("scene_busy"));
    expect(await store().approve()).toBe(false);
    expect(store().metaError).toBe("Sulla scena è già in corso una generazione.");
    expect(store().node?.status).toBe(SceneStatus.StatusDraft);
    expect(store().approving).toBe(false);
    expect(useSummaryStore.getState().byScene).toEqual({});
  });

  it("stale_base reloads the scene and asks to try again", async () => {
    await openReady("uno");
    StudioService.ApproveScene.mockRejectedValue(appError("stale_base"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "testo remoto", 2));
    expect(await store().approve()).toBe(false);
    expect(store().metaError).toMatch(/revisione attiva è cambiata/);
    await vi.advanceTimersByTimeAsync(0);
    expect(ProjectService.GetScene).toHaveBeenCalledTimes(2);
    expect(store().loadedContent).toBe("testo remoto");
  });

  it("one approval at a time", async () => {
    await openReady("uno");
    let finish: (v: unknown) => void = () => undefined;
    StudioService.ApproveScene.mockReturnValueOnce(
      new Promise((r) => {
        finish = r;
      }),
    );
    StudioService.GetJob.mockResolvedValue({ jobId: "sj1", sceneId: "s1", status: "running" });
    const first = store().approve();
    await vi.advanceTimersByTimeAsync(0);
    expect(store().approving).toBe(true);
    expect(await store().approve()).toBe(false);
    finish({ node: approved(), revision: { id: "rA" }, summaryJobId: "sj1" });
    expect(await first).toBe(true);
    expect(StudioService.ApproveScene).toHaveBeenCalledTimes(1);
  });

  it("leaving «Approvata» by hand drops the summary feedback", async () => {
    await openReady("uno");
    useSummaryStore.setState({
      byScene: {
        s1: { jobId: "sj1", status: "completed", facts: [], error: null, errorCode: null },
      },
    });
    ProjectService.UpdateNode.mockResolvedValue(
      node({ id: "s1", status: SceneStatus.StatusDraft }),
    );
    await store().setStatus(SceneStatus.StatusDraft);
    expect(useSummaryStore.getState().byScene).toEqual({});
  });

  it("follows the status the backend sets by itself (it reloads the tree)", async () => {
    await openReady("uno");
    useTreeStore.setState({
      tree: [{ ...node({ id: "s1", status: SceneStatus.StatusInReview }), children: [] }],
    });
    expect(store().node?.status).toBe(SceneStatus.StatusInReview);
  });
});
