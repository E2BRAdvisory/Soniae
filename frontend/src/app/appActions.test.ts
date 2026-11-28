import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { renderHook } from "@testing-library/react";
import {
  AppService,
  ProjectService,
  appError,
  emit,
  listenerCount,
  resetBackend,
  scene,
} from "../test/backend";
import { EVENTS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { useTreeStore } from "../stores/treeStore";
import { useUiStore } from "../stores/uiStore";
import { FLUSH_TIMEOUT_MS, handleAppFlush, handleMenuAction } from "./appActions";
import { useMainStudioEvents } from "./useMainStudioEvents";

async function openSceneWithText(text: string) {
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "base"));
  await useSceneStore.getState().openScene("s1");
  const key = useSceneStore.getState().editorKey;
  useSceneStore.getState().setBaseline("base", key);
  useSceneStore.getState().setContent(text, key);
}

beforeEach(() => {
  resetBackend();
  useProjectStore.setState({
    project: { path: "/p/a.soniae", title: "A" },
    recent: [],
    error: null,
    pendingCreate: null,
    generation: 0,
    booted: true,
  });
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useUiStore.setState({ focusMode: false });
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

afterEach(() => {
  vi.useRealTimers();
});

describe("soniae:menu", () => {
  it("toggle_focus flips the focus mode without touching the backend", async () => {
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(true);
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("open_project saves the draft first, then asks for the file and opens it", async () => {
    await openSceneWithText("modificato");
    ProjectService.ChooseProjectToOpen.mockResolvedValue("/p/b.soniae");
    ProjectService.OpenProject.mockResolvedValue({ title: "B" });
    await handleMenuAction("open_project");

    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      ProjectService.OpenProject.mock.invocationCallOrder[0],
    );
    expect(ProjectService.OpenProject).toHaveBeenCalledWith("/p/b.soniae");
    expect(useProjectStore.getState().project).toEqual({ path: "/p/b.soniae", title: "B" });
    // A different project: the old scene is gone.
    expect(useSceneStore.getState().sceneId).toBeNull();
  });

  it("open_project does nothing when the native dialog is canceled", async () => {
    ProjectService.ChooseProjectToOpen.mockResolvedValue("");
    await handleMenuAction("open_project");
    expect(ProjectService.OpenProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().error).toBeNull();
  });

  it("new_project asks for the file name and waits for the title", async () => {
    ProjectService.ChooseProjectToCreate.mockResolvedValue("/p/Romanzo.soniae");
    await handleMenuAction("new_project");
    expect(ProjectService.ChooseProjectToCreate).toHaveBeenCalledWith("Nuovo progetto");
    expect(useProjectStore.getState().pendingCreate).toEqual({
      path: "/p/Romanzo.soniae",
      suggestedTitle: "Romanzo",
    });
    expect(ProjectService.CreateProject).not.toHaveBeenCalled();
  });

  it("close_project flushes, closes and clears the workspace", async () => {
    await openSceneWithText("da salvare");
    await handleMenuAction("close_project");
    expect(ProjectService.SaveDraft).toHaveBeenCalled();
    expect(ProjectService.CloseProject).toHaveBeenCalled();
    expect(useProjectStore.getState().project).toBeNull();
    expect(useSceneStore.getState().sceneId).toBeNull();
  });

  it("close_project is refused, and the text kept, when the draft cannot be saved", async () => {
    await openSceneWithText("non salvabile");
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await handleMenuAction("close_project");
    expect(ProjectService.CloseProject).not.toHaveBeenCalled();
    expect(useProjectStore.getState().project).not.toBeNull();
    expect(useProjectStore.getState().error).toMatch(/non è stato salvato/);
  });

  it("save_version snapshots the current scene and confirms visually", async () => {
    await openSceneWithText("testo");
    ProjectService.SnapshotScene.mockResolvedValue({ versionNum: 2 });
    await handleMenuAction("save_version");
    expect(ProjectService.SnapshotScene).toHaveBeenCalledWith("s1");
    expect(useSceneStore.getState().notice).toMatchObject({ kind: "success" });
  });

  it("ignores unknown actions", async () => {
    await handleMenuAction("qualcosa_di_nuovo");
    expect(ProjectService.OpenProject).not.toHaveBeenCalled();
  });
});

describe("soniae:app:flush", () => {
  it("saves the draft then confirms with the same token", async () => {
    await openSceneWithText("chiusura");
    await handleAppFlush("tok-1");
    expect(ProjectService.SaveDraft).toHaveBeenCalledWith(
      expect.objectContaining({ contentMd: "chiusura" }),
    );
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-1");
    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      AppService.FlushDone.mock.invocationCallOrder[0],
    );
  });

  it("confirms even when saving fails", async () => {
    await openSceneWithText("x");
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await handleAppFlush("tok-2");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-2");
  });

  it("confirms within the deadline even when saving hangs", async () => {
    await openSceneWithText("x");
    vi.useFakeTimers();
    ProjectService.SaveDraft.mockImplementation(() => new Promise(() => undefined));
    const p = handleAppFlush("tok-3");
    await vi.advanceTimersByTimeAsync(FLUSH_TIMEOUT_MS - 1);
    expect(AppService.FlushDone).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-3");
    expect(FLUSH_TIMEOUT_MS).toBeLessThan(3000);
  });

  it("confirms with no project open", async () => {
    await handleAppFlush("tok-4");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-4");
  });
});

describe("useMainStudioEvents", () => {
  it("routes events to the stores and releases every listener on unmount", async () => {
    const { unmount } = renderHook(() => useMainStudioEvents());
    expect(listenerCount(EVENTS.projectChanged)).toBe(1);
    expect(listenerCount(EVENTS.menu)).toBe(1);
    expect(listenerCount(EVENTS.appFlush)).toBe(1);

    emit(EVENTS.projectChanged, { open: true, path: "/p/a.soniae", title: "Nuovo titolo" });
    expect(useProjectStore.getState().project).toEqual({
      path: "/p/a.soniae",
      title: "Nuovo titolo",
    });
    expect(useProjectStore.getState().generation).toBe(0); // same project: no remount

    emit(EVENTS.menu, { action: "toggle_focus" });
    expect(useUiStore.getState().focusMode).toBe(true);

    emit(EVENTS.appFlush, { token: "abc" });
    await vi.waitFor(() => expect(AppService.FlushDone).toHaveBeenCalledWith("abc"));

    unmount();
    expect(listenerCount(EVENTS.projectChanged)).toBe(0);
    expect(listenerCount(EVENTS.menu)).toBe(0);
    expect(listenerCount(EVENTS.appFlush)).toBe(0);
  });

  it("a project that changes resets scene state, a closed one empties the project", async () => {
    renderHook(() => useMainStudioEvents());
    await openSceneWithText("x");
    emit(EVENTS.projectChanged, { open: true, path: "/p/altro.soniae", title: "Altro" });
    expect(useSceneStore.getState().sceneId).toBeNull();
    expect(useProjectStore.getState().generation).toBe(1);

    emit(EVENTS.projectChanged, { open: false, path: "", title: "" });
    expect(useProjectStore.getState().project).toBeNull();
    expect(useProjectStore.getState().generation).toBe(2);
  });

  it("learns the open project at startup and its path from the event", async () => {
    useProjectStore.setState({ project: null, booted: false });
    ProjectService.GetProjectMeta.mockResolvedValue({ title: "Già aperto" });
    renderHook(() => useMainStudioEvents());
    await vi.waitFor(() => expect(useProjectStore.getState().booted).toBe(true));
    expect(useProjectStore.getState().project).toEqual({ path: "", title: "Già aperto" });
    emit(EVENTS.projectChanged, { open: true, path: "/p/g.soniae", title: "Già aperto" });
    expect(useProjectStore.getState().project?.path).toBe("/p/g.soniae");
    expect(useProjectStore.getState().generation).toBe(0);
  });
});
