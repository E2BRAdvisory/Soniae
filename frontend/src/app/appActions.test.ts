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
import { useSearchStore } from "../stores/searchStore";
import { useTreeStore } from "../stores/treeStore";
import { useUiStore } from "../stores/uiStore";
import { registerUnsavedForm, resetUnsaved, useUnsavedStore } from "../stores/unsavedStore";
import {
  ACTION_DEDUPE_MS,
  FLUSH_TIMEOUT_MS,
  handleAppFlush,
  handleMenuAction,
  resetActionDedupe,
  runLayoutAction,
} from "./appActions";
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
  resetActionDedupe();
  resetUnsaved();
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
  useUiStore.setState({
    focusMode: false,
    navigatorOpen: true,
    inspectorOpen: true,
    shortcutsOpen: false,
    view: "manuscript",
  });
  useSearchStore.getState().reset();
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
  it("toggle_focus flips the focus mode of the open scene without touching the backend", async () => {
    await openSceneWithText("base");
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(true);
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(false);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
  });

  it("toggle_focus does nothing without a scene or outside the manuscript view, but always leaves Focus", async () => {
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(false);

    await openSceneWithText("base");
    useUiStore.getState().setView("bible");
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(false);

    useUiStore.setState({ focusMode: true });
    await handleMenuAction("toggle_focus");
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("the same action from the menu and the keyboard within 150 ms runs once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    await openSceneWithText("base");
    expect(runLayoutAction("toggle_navigator", "keyboard")).toBe(true);
    await handleMenuAction("toggle_navigator");
    expect(useUiStore.getState().navigatorOpen).toBe(false);

    // A later press is a new one, from either source.
    vi.setSystemTime(1_000_000 + ACTION_DEDUPE_MS);
    await handleMenuAction("toggle_navigator");
    expect(useUiStore.getState().navigatorOpen).toBe(true);
    // Two presses of the same source are never merged.
    vi.setSystemTime(1_000_000 + 2 * ACTION_DEDUPE_MS);
    runLayoutAction("toggle_navigator", "keyboard");
    runLayoutAction("toggle_navigator", "keyboard");
    expect(useUiStore.getState().navigatorOpen).toBe(true);
    runLayoutAction("toggle_navigator", "keyboard");
    expect(useUiStore.getState().navigatorOpen).toBe(false);
  });

  it("runLayoutAction ignores actions it does not own", () => {
    expect(runLayoutAction("save_version", "menu")).toBe(false);
  });

  it("toggle_navigator and toggle_inspector flip the panels without saving anything", async () => {
    await openSceneWithText("modificato");
    await handleMenuAction("toggle_navigator");
    expect(useUiStore.getState().navigatorOpen).toBe(false);
    await handleMenuAction("toggle_inspector");
    expect(useUiStore.getState().inspectorOpen).toBe(false);
    await handleMenuAction("toggle_navigator");
    await handleMenuAction("toggle_inspector");
    expect(useUiStore.getState().navigatorOpen).toBe(true);
    expect(useUiStore.getState().inspectorOpen).toBe(true);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
  });

  it("search opens the global search (only with a project), without saving", async () => {
    await openSceneWithText("modificato");
    await handleMenuAction("search");
    expect(useSearchStore.getState().open).toBe(true);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();

    useSearchStore.getState().closeDialog();
    useProjectStore.setState({ project: null });
    await handleMenuAction("search");
    expect(useSearchStore.getState().open).toBe(false);
  });

  it("shortcuts opens the shortcuts dialog, with or without a project, without saving", async () => {
    await openSceneWithText("modificato");
    await handleMenuAction("shortcuts");
    expect(useUiStore.getState().shortcutsOpen).toBe(true);
    expect(ProjectService.SaveDraft).not.toHaveBeenCalled();
    expect(useSearchStore.getState().open).toBe(false);

    useUiStore.getState().closeShortcuts();
    useProjectStore.setState({ project: null });
    await handleMenuAction("shortcuts");
    expect(useUiStore.getState().shortcutsOpen).toBe(true);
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
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-1", true);
    expect(ProjectService.SaveDraft.mock.invocationCallOrder[0]).toBeLessThan(
      AppService.FlushDone.mock.invocationCallOrder[0],
    );
  });

  it("answers saved=false and offers «Esci comunque» when saving fails", async () => {
    await openSceneWithText("x");
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await handleAppFlush("tok-2");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-2", false);
    expect(useUnsavedStore.getState().quit?.reasons).toEqual(["il testo della scena aperta"]);
    // The local text is still there for the author.
    expect(useSceneStore.getState().saveStatus).toBe("error");
  });

  it("answers saved=false when the beat cannot be saved", async () => {
    await openSceneWithText("base");
    useSceneStore.getState().setBeat("nuovo beat");
    ProjectService.UpdateNode.mockRejectedValue(appError("internal"));
    await handleAppFlush("tok-beat");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-beat", false);
    expect(useUnsavedStore.getState().quit?.reasons).toEqual(["il beat della scena"]);
  });

  it("answers saved=false while a draft conflict is unresolved", async () => {
    await openSceneWithText("locale");
    ProjectService.SaveDraft.mockRejectedValue(appError("draft_conflict"));
    ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "altro testo", 5));
    await handleAppFlush("tok-conf");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-conf", false);
    // The conflict stays visible and the local text is kept in it.
    expect(useSceneStore.getState().conflict?.localContent).toBe("locale");
  });

  it("answers saved=false when a form has unsaved edits, and saves the draft anyway", async () => {
    await openSceneWithText("bozza");
    registerUnsavedForm({
      id: "bible",
      label: "la scheda della Story Bible",
      isDirty: () => true,
      canSave: () => true,
      save: vi.fn().mockResolvedValue(true),
    });
    await handleAppFlush("tok-form");
    expect(ProjectService.SaveDraft).toHaveBeenCalled();
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-form", false);
    expect(useUnsavedStore.getState().quit?.reasons).toEqual(["la scheda della Story Bible"]);
  });

  it("answers saved=false within the deadline when saving hangs (safe choice)", async () => {
    await openSceneWithText("x");
    vi.useFakeTimers();
    ProjectService.SaveDraft.mockImplementation(() => new Promise(() => undefined));
    const p = handleAppFlush("tok-3");
    await vi.advanceTimersByTimeAsync(FLUSH_TIMEOUT_MS - 1);
    expect(AppService.FlushDone).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-3", false);
    expect(FLUSH_TIMEOUT_MS).toBeLessThan(3000);
    expect(useUnsavedStore.getState().quit).not.toBeNull();
  });

  it("«Esci comunque» calls QuitWithoutSaving; «Annulla» keeps the window open", async () => {
    await openSceneWithText("x");
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await handleAppFlush("tok-q");
    useUnsavedStore.getState().cancelQuit();
    expect(useUnsavedStore.getState().quit).toBeNull();
    expect(AppService.QuitWithoutSaving).not.toHaveBeenCalled();
    expect(useSceneStore.getState().sceneId).toBe("s1");

    await handleAppFlush("tok-q2");
    await useUnsavedStore.getState().quitAnyway();
    expect(AppService.QuitWithoutSaving).toHaveBeenCalledTimes(1);
  });

  it("shows the error when QuitWithoutSaving fails and keeps the dialog", async () => {
    await openSceneWithText("x");
    ProjectService.SaveDraft.mockRejectedValue(appError("internal"));
    await handleAppFlush("tok-q3");
    AppService.QuitWithoutSaving.mockRejectedValue(appError("internal"));
    await useUnsavedStore.getState().quitAnyway();
    expect(useUnsavedStore.getState().quit?.error).toBeTruthy();
  });

  it("confirms with no project open", async () => {
    await handleAppFlush("tok-4");
    expect(AppService.FlushDone).toHaveBeenCalledWith("tok-4", true);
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

    emit(EVENTS.menu, { action: "toggle_navigator" });
    expect(useUiStore.getState().navigatorOpen).toBe(false);

    emit(EVENTS.appFlush, { token: "abc" });
    await vi.waitFor(() => expect(AppService.FlushDone).toHaveBeenCalledWith("abc", true));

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

  it("learns the open project and its path at startup, without GetProjectMeta", async () => {
    useProjectStore.setState({ project: null, booted: false });
    ProjectService.GetOpenProject.mockResolvedValue({ path: "/p/g.soniae", title: "Già aperto" });
    renderHook(() => useMainStudioEvents());
    await vi.waitFor(() => expect(useProjectStore.getState().booted).toBe(true));
    expect(useProjectStore.getState().project).toEqual({
      path: "/p/g.soniae",
      title: "Già aperto",
    });
    expect(ProjectService.GetProjectMeta).not.toHaveBeenCalled();
    emit(EVENTS.projectChanged, { open: true, path: "/p/g.soniae", title: "Già aperto" });
    expect(useProjectStore.getState().generation).toBe(0);
  });
});
