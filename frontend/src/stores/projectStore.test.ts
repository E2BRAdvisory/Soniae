import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { JobStatus, PipelineMode, type JobInfo } from "../lib/backend";
import { ProjectService, StudioService, resetBackend, scene, treeNode } from "../test/backend";
import { usePipelineStore } from "./pipelineStore";
import { useProjectStore } from "./projectStore";
import { useSceneStore } from "./sceneStore";
import { useTreeStore } from "./treeStore";
import { registerUnsavedForm, resetUnsaved, useUnsavedStore } from "./unsavedStore";

function job(over: Partial<JobInfo> & { jobId: string; sceneId: string }): JobInfo {
  return {
    mode: PipelineMode.ModeWriter,
    stage: "writing",
    status: JobStatus.JobRunning,
    startedAt: "2026-11-28T10:00:00Z",
    finishedAt: null,
    snapshotRevisionId: "snap-1",
    revisionId: "",
    model: "m",
    truncated: false,
    partial: false,
    errorCode: "",
    iteration: 0,
    facts: [],
    ...over,
  };
}

beforeEach(() => {
  resetBackend();
  resetUnsaved();
  useProjectStore.setState({
    booted: false,
    project: null,
    generation: 0,
    recent: [],
    error: null,
    pendingCreate: null,
    busy: false,
  });
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  usePipelineStore.getState().reset();
  ProjectService.SaveDraft.mockImplementation(
    async (i: { sceneId: string; contentMd: string }) => ({
      sceneId: i.sceneId,
      contentMd: i.contentMd,
      baseRevisionId: null,
      draftVersion: 2,
      updatedAt: "",
    }),
  );
});

describe("boot", () => {
  it("uses GetOpenProject: the path is known and GetProjectMeta is never called", async () => {
    ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/a.soniae", title: "A" });
    await useProjectStore.getState().boot();
    expect(useProjectStore.getState().project).toEqual({ path: "/p/a.soniae", title: "A" });
    expect(ProjectService.GetProjectMeta).not.toHaveBeenCalled();
    expect(useProjectStore.getState().booted).toBe(true);
  });

  it("null means no project: the recent list is loaded and there is no error", async () => {
    await useProjectStore.getState().boot();
    expect(useProjectStore.getState().project).toBeNull();
    expect(useProjectStore.getState().error).toBeNull();
    expect(ProjectService.ListRecentProjects).toHaveBeenCalled();
  });

  it("reload with A open, then opening B: the workspace of A is dropped, nothing is saved into B", async () => {
    ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/a.soniae", title: "A" });
    await useProjectStore.getState().boot();
    ProjectService.GetScene.mockResolvedValueOnce(scene("sA", "testo di A"));
    await useSceneStore.getState().openScene("sA");
    const key = useSceneStore.getState().editorKey;
    useSceneStore.getState().setBaseline("testo di A", key);
    useSceneStore.getState().setContent("testo di A modificato", key);

    ProjectService.OpenProject.mockResolvedValue({ title: "B" });
    expect(await useProjectStore.getState().openPath("/p/b.soniae")).toBe(true);
    // Leaving A saved its text first (into A), then the workspace was reset.
    expect(ProjectService.SaveDraft).toHaveBeenCalledTimes(1);
    ProjectService.SaveDraft.mockClear();
    expect(useSceneStore.getState().sceneId).toBeNull();
    expect(useProjectStore.getState().generation).toBe(1);

    // A late autosave tick or flush must not write anything with the id of A.
    await useSceneStore.getState().flush();
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
  });

  it("a project with an unknown path replaced by one with a path is another project", () => {
    useProjectStore.setState({ project: { path: "", title: "A" } });
    useSceneStore.setState({ sceneId: "sA" });
    useProjectStore.getState().applyChanged(true, "/p/b.soniae", "B");
    expect(useSceneStore.getState().sceneId).toBeNull();
    expect(useProjectStore.getState().generation).toBe(1);
    expect(useProjectStore.getState().project).toEqual({ path: "/p/b.soniae", title: "B" });
  });

  it("a title change on the same path keeps the workspace", () => {
    useProjectStore.setState({ project: { path: "/p/a.soniae", title: "A" } });
    useSceneStore.setState({ sceneId: "sA" });
    useProjectStore.getState().applyChanged(true, "/p/a.soniae", "A2");
    expect(useSceneStore.getState().sceneId).toBe("sA");
    expect(useProjectStore.getState().generation).toBe(0);
  });
});

describe("boot restores the jobs of the project", () => {
  beforeEach(() => {
    ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/a.soniae", title: "A" });
  });

  it("a running job locks the scene and shows its stage; a completed undecided one is a proposal", async () => {
    ProjectService.GetTree.mockResolvedValue([
      treeNode({ id: "s1", activeRevisionId: "snap-1" }),
      treeNode({ id: "s2", activeRevisionId: "snap-2" }),
      treeNode({ id: "s3", activeRevisionId: "human-after-accept" }),
      treeNode({ id: "s4", activeRevisionId: "snap-4" }),
    ]);
    StudioService.ListJobs.mockResolvedValue([
      job({ jobId: "j1", sceneId: "s1", snapshotRevisionId: "snap-1", stage: "writing" }),
      job({
        jobId: "j2",
        sceneId: "s2",
        status: JobStatus.JobCompleted,
        stage: "completed",
        snapshotRevisionId: "snap-2",
        revisionId: "rev-2",
        finishedAt: "2026-11-28T10:01:00Z",
      }),
      // Already accepted: the active revision moved on from the snapshot.
      job({
        jobId: "j3",
        sceneId: "s3",
        status: JobStatus.JobCompleted,
        snapshotRevisionId: "snap-3",
        revisionId: "rev-3",
      }),
      // Failed jobs have nothing to decide.
      job({ jobId: "j4", sceneId: "s4", status: JobStatus.JobFailed, errorCode: "auth" }),
    ]);
    ProjectService.GetRevision.mockResolvedValue({ contentMd: "Testo della proposta." });
    // GetJob confirms the real state of the running job.
    StudioService.GetJob.mockResolvedValue(job({ jobId: "j1", sceneId: "s1" }));

    await useProjectStore.getState().boot();
    await vi.waitFor(() => expect(usePipelineStore.getState().byScene.s2).toBeDefined());

    const by = usePipelineStore.getState().byScene;
    expect(by.s1).toMatchObject({ jobId: "j1", status: "running", stage: "writing" });
    expect(by.s2).toMatchObject({
      jobId: "j2",
      status: "completed",
      proposal: "Testo della proposta.",
      snapshotRevisionId: "snap-2",
      revisionId: "rev-2",
    });
    expect(by.s3).toBeUndefined();
    expect(by.s4).toBeUndefined();

    // Opening the scene with a running job: the draft is locked.
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "bozza"));
    await useSceneStore.getState().openScene("s1");
    expect(useSceneStore.getState().locked).toBe(true);
  });

  it("only the newest job of a scene counts", async () => {
    ProjectService.GetTree.mockResolvedValue([treeNode({ id: "s1", activeRevisionId: "snap-1" })]);
    StudioService.ListJobs.mockResolvedValue([
      job({ jobId: "new", sceneId: "s1", status: JobStatus.JobCanceled }),
      job({
        jobId: "old",
        sceneId: "s1",
        status: JobStatus.JobCompleted,
        snapshotRevisionId: "snap-1",
        revisionId: "rev-old",
      }),
    ]);
    await useProjectStore.getState().boot();
    await vi.waitFor(() => expect(StudioService.ListJobs).toHaveBeenCalled());
    await Promise.resolve();
    expect(usePipelineStore.getState().byScene.s1).toBeUndefined();
  });

  it("a failing ListJobs does not break the boot", async () => {
    StudioService.ListJobs.mockRejectedValue(new Error("boom"));
    await useProjectStore.getState().boot();
    expect(useProjectStore.getState().booted).toBe(true);
    expect(useProjectStore.getState().project?.title).toBe("A");
    expect(usePipelineStore.getState().byScene).toEqual({});
  });
});

describe("unsaved forms before leaving the project", () => {
  function dirtyForm(over: Partial<Parameters<typeof registerUnsavedForm>[0]> = {}) {
    const save = vi.fn().mockResolvedValue(true);
    registerUnsavedForm({
      id: "bible",
      label: "la Story Bible",
      isDirty: () => true,
      canSave: () => true,
      save,
      ...over,
    });
    return save;
  }
  async function prompt() {
    await vi.waitFor(() => expect(useUnsavedStore.getState().leave).not.toBeNull());
    return useUnsavedStore.getState().leave!;
  }

  beforeEach(() => {
    useProjectStore.setState({ project: { path: "/p/a.soniae", title: "A" }, booted: true });
    ProjectService.OpenProject.mockResolvedValue({ title: "B" });
  });

  it("asks first; Annulla keeps the project and the form", async () => {
    dirtyForm();
    const p = useProjectStore.getState().openPath("/p/b.soniae");
    expect((await prompt()).labels).toEqual(["la Story Bible"]);
    await useUnsavedStore.getState().answerLeave("cancel");
    expect(await p).toBe(false);
    expect(ProjectService.OpenProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project?.title).toBe("A");
  });

  it("Scarta goes on without saving the form", async () => {
    const save = dirtyForm();
    const p = useProjectStore.getState().openPath("/p/b.soniae");
    await prompt();
    await useUnsavedStore.getState().answerLeave("discard");
    expect(await p).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(ProjectService.OpenProject).toHaveBeenCalled();
  });

  it("Salva saves the form, then opens; a failed save cancels the operation", async () => {
    const save = dirtyForm();
    const p = useProjectStore.getState().openPath("/p/b.soniae");
    await prompt();
    await useUnsavedStore.getState().answerLeave("save");
    expect(await p).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(
      ProjectService.OpenProject.mock.invocationCallOrder[0],
    );

    resetUnsaved();
    ProjectService.OpenProject.mockClear();
    useProjectStore.setState({ project: { path: "/p/b.soniae", title: "B" } });
    dirtyForm({ save: vi.fn().mockResolvedValue(false) });
    const q = useProjectStore.getState().openPath("/p/c.soniae");
    await prompt();
    await useUnsavedStore.getState().answerLeave("save");
    expect(await q).toBe(false);
    expect(ProjectService.OpenProject).not.toHaveBeenCalled();
  });

  it("an invalid form does not offer Salva", async () => {
    dirtyForm({ canSave: () => false });
    void useProjectStore.getState().closeProject();
    expect((await prompt()).canSave).toBe(false);
    await useUnsavedStore.getState().answerLeave("cancel");
    expect(ProjectService.CloseProject).not.toHaveBeenCalled();
  });

  it("closing and creating are guarded too; clean forms do not ask", async () => {
    dirtyForm({ isDirty: () => false });
    expect(await useProjectStore.getState().closeProject()).toBe(true);
    expect(useUnsavedStore.getState().leave).toBeNull();

    useProjectStore.setState({ project: { path: "/p/a.soniae", title: "A" } });
    resetUnsaved();
    dirtyForm();
    ProjectService.CreateProject.mockResolvedValue({ title: "N" });
    const p = useProjectStore.getState().createProject("/p/n", "N");
    await prompt();
    await useUnsavedStore.getState().answerLeave("cancel");
    expect(await p).toBe(false);
    expect(ProjectService.CreateProject).not.toHaveBeenCalled();
  });
});
