import { create } from "zustand";

/** Layout state of the Main Studio window (not persisted). */
interface UiState {
  navigatorOpen: boolean;
  inspectorOpen: boolean;
  /** Focus mode hides Navigator and Inspector (menu action toggle_focus). */
  focusMode: boolean;
  toggleNavigator: () => void;
  toggleInspector: () => void;
  toggleFocus: () => void;
}

export const useUiStore = create<UiState>()((set) => ({
  navigatorOpen: true,
  inspectorOpen: true,
  focusMode: false,
  toggleNavigator: () => set((s) => ({ navigatorOpen: !s.navigatorOpen })),
  toggleInspector: () => set((s) => ({ inspectorOpen: !s.inspectorOpen })),
  toggleFocus: () => set((s) => ({ focusMode: !s.focusMode })),
}));
