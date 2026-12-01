/**
 * Interface preferences (theme, editor text size and column width, typewriter mode).
 *
 * Rules:
 *  - the configuration lives in Go (config.json) and is shared by both windows: `start`
 *    loads it and applies soniae:ui:prefs, which the backend emits after every save, so the
 *    Main Studio and the Model Matrix agree;
 *  - `preview` only changes what is shown (slider being dragged); `save` applies the change
 *    at once and rolls it back to the last confirmed value if the backend refuses it;
 *  - the answer of an older save never overrides a newer one, and an event that arrives while
 *    a save is in flight only updates the confirmed value.
 */
import { create } from "zustand";
import { AppService, type UIPrefs } from "../lib/backend";
import { EVENTS, onEvent } from "../lib/events";
import { userMessage } from "../lib/errors";

export type ThemeChoice = "system" | "light" | "dark";

export const THEME_CHOICES: readonly ThemeChoice[] = ["system", "light", "dark"];
export const FONT_SIZE_RANGE = { min: 14, max: 24, step: 1 } as const;
export const WIDTH_RANGE = { min: 600, max: 1000, step: 20 } as const;

/** Defaults of the backend (internal/appconfig), used until the real ones arrive. */
export const DEFAULT_PREFS: UIPrefs = {
  theme: "system",
  editorFontSize: 17,
  editorWidth: 760,
  typewriter: false,
};

export function themeChoice(theme: string): ThemeChoice {
  return THEME_CHOICES.includes(theme as ThemeChoice) ? (theme as ThemeChoice) : "system";
}

type Status = "idle" | "loading" | "ready" | "error";

interface UiPrefsState {
  /** What is shown now (may include a preview not saved yet). */
  prefs: UIPrefs;
  /** Last value confirmed by the backend: the rollback target. */
  saved: UIPrefs;
  status: Status;
  /** Italian message of the last failed load or save. */
  error: string | null;
  load: () => Promise<void>;
  /** soniae:ui:prefs. */
  apply: (prefs: UIPrefs) => void;
  preview: (patch: Partial<UIPrefs>) => void;
  save: (patch: Partial<UIPrefs>) => Promise<boolean>;
  clearError: () => void;
  reset: () => void;
}

let loadSeq = 0;
let saveSeq = 0;
let inFlight = 0;

export const useUiPrefsStore = create<UiPrefsState>()((set, get) => ({
  prefs: DEFAULT_PREFS,
  saved: DEFAULT_PREFS,
  status: "idle",
  error: null,
  load: async () => {
    const seq = ++loadSeq;
    const savesAtStart = saveSeq;
    set({ status: "loading" });
    try {
      const prefs = await AppService.GetUIPrefs();
      // A newer load or a save in the meantime wins.
      if (seq !== loadSeq || saveSeq !== savesAtStart) {
        if (seq === loadSeq) set({ status: "ready" });
        return;
      }
      set({ prefs, saved: prefs, status: "ready", error: null });
    } catch (err) {
      if (seq === loadSeq) {
        set({ status: "error", error: `Preferenze non lette: ${userMessage(err)}` });
      }
    }
  },
  apply: (prefs) =>
    set((s) => ({
      saved: prefs,
      prefs: inFlight > 0 ? s.prefs : prefs,
      status: "ready",
    })),
  preview: (patch) => set((s) => ({ prefs: { ...s.prefs, ...patch } })),
  save: async (patch) => {
    const seq = ++saveSeq;
    const next = { ...get().prefs, ...patch };
    set({ prefs: next, error: null });
    inFlight++;
    try {
      await AppService.SetUIPrefs(next);
      set({ saved: next });
      return true;
    } catch (err) {
      // Only the newest save decides the rollback: an older failure leaves the newer value alone.
      if (seq === saveSeq) {
        set((s) => ({
          prefs: s.saved,
          error: `Preferenze non salvate: ${userMessage(err)}`,
        }));
      }
      return false;
    } finally {
      inFlight--;
    }
  },
  clearError: () => set({ error: null }),
  reset: () => {
    loadSeq++;
    saveSeq = 0;
    inFlight = 0;
    set({ prefs: DEFAULT_PREFS, saved: DEFAULT_PREFS, status: "idle", error: null });
  },
}));

/** Loads the preferences and follows soniae:ui:prefs; returns the unsubscribe function. */
export function startUiPrefs(): () => void {
  const off = onEvent(EVENTS.uiPrefs, (ev) => useUiPrefsStore.getState().apply(ev.prefs));
  void useUiPrefsStore.getState().load();
  return off;
}
