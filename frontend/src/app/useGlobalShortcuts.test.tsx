import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../test/backend")).servicesModule,
);
vi.mock("../lib/events", async (orig) => ({
  ...(await orig<typeof import("../lib/events")>()),
  onEvent: (await import("../test/backend")).onEvent,
}));

import { fireEvent, renderHook } from "@testing-library/react";
import { ProjectService, resetBackend, scene } from "../test/backend";
import { EVENTS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { useSearchStore } from "../stores/searchStore";
import { useUiStore } from "../stores/uiStore";
import { emit } from "../test/backend";
import { ACTION_DEDUPE_MS, resetActionDedupe } from "./appActions";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useMainStudioEvents } from "./useMainStudioEvents";

const press = (init: KeyboardEventInit & { keyCode?: number }) => {
  const ev = new KeyboardEvent("keydown", { cancelable: true, bubbles: true, ...init });
  window.dispatchEvent(ev);
  return ev;
};

beforeEach(async () => {
  resetBackend();
  resetActionDedupe();
  useProjectStore.setState({
    project: { path: "/p/a.soniae", title: "A" },
    booted: true,
    error: null,
    pendingCreate: null,
  });
  useSceneStore.getState().reset();
  useSearchStore.getState().reset();
  useUiStore.setState({
    navigatorOpen: true,
    inspectorOpen: true,
    focusMode: false,
    shortcutsOpen: false,
    view: "manuscript",
  });
  ProjectService.GetScene.mockResolvedValueOnce(scene("s1", "x"));
  await useSceneStore.getState().openScene("s1");
});

describe("useGlobalShortcuts", () => {
  it("runs the app shortcuts and keeps the key from the webview", () => {
    renderHook(() => useGlobalShortcuts());
    const search = press({ key: "F", ctrlKey: true, shiftKey: true });
    expect(search.defaultPrevented).toBe(true);
    expect(useSearchStore.getState().open).toBe(true);

    press({ key: "/", metaKey: true });
    expect(useUiStore.getState().shortcutsOpen).toBe(true);

    press({ key: "Enter", ctrlKey: true, shiftKey: true });
    expect(useUiStore.getState().focusMode).toBe(true);
  });

  it("ignores other keys, Mod+Enter (Genera) and IME composition", () => {
    renderHook(() => useGlobalShortcuts());
    const generate = press({ key: "Enter", ctrlKey: true });
    expect(generate.defaultPrevented).toBe(false);
    press({ key: "b", ctrlKey: true });
    press({ key: "F", ctrlKey: true, shiftKey: true, isComposing: true });
    press({ key: "F", ctrlKey: true, shiftKey: true, keyCode: 229 });
    expect(useSearchStore.getState().open).toBe(false);
    expect(useUiStore.getState().focusMode).toBe(false);
  });

  it("a held key does not toggle again and again", () => {
    renderHook(() => useGlobalShortcuts());
    press({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true });
    const held = press({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true, repeat: true });
    expect(held.defaultPrevented).toBe(true);
    expect(useUiStore.getState().navigatorOpen).toBe(false);
  });

  it("does nothing for project actions without a project, but still shows the help", () => {
    useProjectStore.setState({ project: null });
    renderHook(() => useGlobalShortcuts());
    press({ key: "F", ctrlKey: true, shiftKey: true });
    press({ key: "!", code: "Digit1", ctrlKey: true, shiftKey: true });
    expect(useSearchStore.getState().open).toBe(false);
    expect(useUiStore.getState().navigatorOpen).toBe(true);
    press({ key: "/", ctrlKey: true });
    expect(useUiStore.getState().shortcutsOpen).toBe(true);
  });

  it("runs once when the native menu event and the key both arrive for the same press", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(2_000_000);
      renderHook(() => {
        useMainStudioEvents();
        useGlobalShortcuts();
      });
      // Menu first, then the key (and the reverse): one toggle each time.
      emit(EVENTS.menu, { action: "toggle_inspector" });
      press({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true });
      expect(useUiStore.getState().inspectorOpen).toBe(false);

      vi.setSystemTime(2_000_000 + 10 * ACTION_DEDUPE_MS);
      press({ key: "@", code: "Digit2", ctrlKey: true, shiftKey: true });
      emit(EVENTS.menu, { action: "toggle_inspector" });
      expect(useUiStore.getState().inspectorOpen).toBe(true);

      // Later it is a new press again.
      vi.setSystemTime(2_000_000 + 20 * ACTION_DEDUPE_MS);
      emit(EVENTS.menu, { action: "toggle_inspector" });
      expect(useUiStore.getState().inspectorOpen).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases the listener on unmount", () => {
    const { unmount } = renderHook(() => useGlobalShortcuts());
    unmount();
    fireEvent.keyDown(window, { key: "F", ctrlKey: true, shiftKey: true });
    expect(useSearchStore.getState().open).toBe(false);
  });
});
