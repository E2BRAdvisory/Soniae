import type { StudioView } from "../stores/uiStore";

/** Tabs of the view switcher in the top bar, in order. */
export const VIEW_TABS: { value: StudioView; label: string }[] = [
  { value: "manuscript", label: "Manoscritto" },
  { value: "bible", label: "Story Bible" },
  { value: "project", label: "Progetto" },
];
