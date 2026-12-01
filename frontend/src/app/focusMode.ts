import { useEffect, useRef } from "react";
import { matchesShortcut } from "../lib/shortcuts";
import { useSceneStore } from "../stores/sceneStore";
import { useUiStore } from "../stores/uiStore";

/** Id of the «Focus» button in the top bar: where the keyboard focus goes back when Focus ends. */
export const FOCUS_TOGGLE_ID = "focus-toggle";

/** Focus mode needs the manuscript view with an open scene (FR-04.1). */
export function canEnterFocus(): boolean {
  return useUiStore.getState().view === "manuscript" && useSceneStore.getState().sceneId !== null;
}

/** Toggles Focus; entering is refused (false) when there is no scene to write in. */
export function toggleFocusMode(): boolean {
  const ui = useUiStore.getState();
  if (ui.focusMode) {
    ui.setFocusMode(false);
    return true;
  }
  if (!canEnterFocus()) return false;
  ui.setFocusMode(true);
  return true;
}

/** Puts the cursor in the scene text; without an editor, on the main area. True when something got the focus. */
export function focusEditor(): boolean {
  const main = document.getElementById("main-content");
  if (!main) return false;
  const target =
    main.querySelector<HTMLElement>('[aria-label="Testo della scena"]') ??
    (main.tabIndex === -1 ? main : null);
  if (!target) return false;
  target.focus();
  return document.activeElement === target;
}

/** True while a dialog, menu or list popup is open: Escape belongs to it. */
function popupOpen(): boolean {
  return (
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .milkdown-slash-menu[data-show="true"]',
    ) !== null
  );
}

/**
 * Keeps Focus mode consistent for the workspace: it ends when the view or the scene goes away,
 * Escape leaves it (only when nothing else handled the key and no popup is open), the cursor
 * goes to the editor on entering and back to the «Focus» button on leaving.
 */
export function useFocusMode(): void {
  const focusMode = useUiStore((s) => s.focusMode);
  const inManuscript = useUiStore((s) => s.view === "manuscript");
  const hasScene = useSceneStore((s) => s.sceneId !== null);
  const allowed = inManuscript && hasScene;
  const previous = useRef(focusMode);

  useEffect(() => {
    if (focusMode && !allowed) useUiStore.getState().setFocusMode(false);
  }, [focusMode, allowed]);

  useEffect(() => {
    if (!focusMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !matchesShortcut(e, "exitFocus")) return;
      if (popupOpen()) return;
      e.preventDefault();
      useUiStore.getState().setFocusMode(false);
    };
    // Bubble phase: the editor and its menus (Crepe slash menu) get the key first.
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode]);

  useEffect(() => {
    if (previous.current === focusMode) return;
    previous.current = focusMode;
    if (focusMode) focusEditor();
    else document.getElementById(FOCUS_TOGGLE_ID)?.focus();
  }, [focusMode]);
}
