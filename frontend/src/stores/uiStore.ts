import { create } from "zustand";

/** Views of the Main Studio center area. */
export type StudioView = "manuscript" | "bible" | "project";

/** Layout state of the Main Studio window (not persisted). */
interface UiState {
  navigatorOpen: boolean;
  inspectorOpen: boolean;
  /** Focus mode hides Navigator and Inspector (menu action toggle_focus). */
  focusMode: boolean;
  view: StudioView;
  /** «Write + Review» runs Auto-Refine (the Writer rewrites while the score is under the threshold). */
  autoRefine: boolean;
  /** Views already shown: they are mounted on first visit and kept (hidden) afterwards, so drafts survive. */
  visited: Record<StudioView, boolean>;
  /** Why the last view change was refused (unsaved scene text). */
  viewError: string | null;
  toggleNavigator: () => void;
  toggleInspector: () => void;
  toggleFocus: () => void;
  setAutoRefine: (on: boolean) => void;
  /** Low-level: use switchView() (app/viewActions) so the scene is saved first. */
  setView: (view: StudioView) => void;
  setViewError: (message: string | null) => void;
  reset: () => void;
}

const INITIAL_VIEWS = { manuscript: true, bible: false, project: false };

export const useUiStore = create<UiState>()((set) => ({
  navigatorOpen: true,
  inspectorOpen: true,
  focusMode: false,
  view: "manuscript",
  autoRefine: false,
  visited: INITIAL_VIEWS,
  viewError: null,
  toggleNavigator: () => set((s) => ({ navigatorOpen: !s.navigatorOpen })),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  toggleFocus: () => set((s) => ({ focusMode: !s.focusMode })),
  setAutoRefine: (autoRefine) => set({ autoRefine }),
  setView: (view) =>
    set((s) => ({ view, viewError: null, visited: { ...s.visited, [view]: true } })),
  setViewError: (viewError) => set({ viewError }),
  reset: () =>
    set({ view: "manuscript", visited: INITIAL_VIEWS, viewError: null, autoRefine: false }),
}));
