import { useEffect } from "react";
import { findGlobalShortcut, matchesShortcut } from "../lib/shortcuts";
import { useExportStore } from "../stores/exportStore";
import { useProjectStore } from "../stores/projectStore";
import { runLayoutAction } from "./appActions";

/**
 * Keyboard shortcuts of the app (lib/shortcuts.ts): search, Focus, Navigator, Inspector and the
 * help dialog. They mirror the native menu accelerators, which the desktop shell may catch first
 * (the browser build has no menu): runLayoutAction drops the second delivery of the same press.
 * Mounted once, by the Main Studio window.
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key held down repeats keydown; an IME composition owns its keys.
      if (e.isComposing || e.keyCode === 229) return;
      // «Esporta manoscritto» has no native menu entry: it is handled here only.
      if (matchesShortcut(e, "export")) {
        e.preventDefault();
        if (!e.repeat && useProjectStore.getState().project) useExportStore.getState().openDialog();
        return;
      }
      const shortcut = findGlobalShortcut(e);
      if (!shortcut?.action) return;
      e.preventDefault();
      if (!e.repeat) runLayoutAction(shortcut.action, "keyboard");
    };
    // Capture: the editor (ProseMirror) and the webview bind keys of their own.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
