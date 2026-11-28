/** Compact revision list of the scene shown in the Inspector (the full history arrives in M6). */
import { create } from "zustand";
import { ProjectService, type RevisionSummary } from "../lib/backend";
import { userMessage } from "../lib/errors";

type LoadStatus = "idle" | "loading" | "ready" | "error";

interface RevisionsState {
  sceneId: string | null;
  items: RevisionSummary[];
  status: LoadStatus;
  error: string | null;
  load: (sceneId: string) => Promise<void>;
  reset: () => void;
}

/** Only the newest request may write: scene changes and reloads race. */
let seq = 0;

export const useRevisionsStore = create<RevisionsState>()((set, get) => ({
  sceneId: null,
  items: [],
  status: "idle",
  error: null,

  load: async (sceneId) => {
    const mine = ++seq;
    // A different scene starts from an empty list; a reload keeps showing the old one.
    if (get().sceneId !== sceneId) set({ sceneId, items: [], status: "loading", error: null });
    else set({ error: null });
    try {
      const list = await ProjectService.ListRevisions(sceneId);
      if (mine !== seq) return;
      set({ items: list ?? [], status: "ready" });
    } catch (err) {
      if (mine === seq) set({ status: "error", error: userMessage(err) });
    }
  },

  reset: () => {
    seq++;
    set({ sceneId: null, items: [], status: "idle", error: null });
  },
}));
