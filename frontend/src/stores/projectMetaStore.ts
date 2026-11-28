/**
 * Project metadata (FR-01.2) and pipeline settings of the open project.
 * Saved explicitly from the Progetto view; reset when the project changes.
 */
import { create } from "zustand";
import { ProjectService, type ProjectMeta, type ProjectSettings } from "../lib/backend";
import { userMessage } from "../lib/errors";

type LoadStatus = "idle" | "loading" | "ready" | "error";

interface ProjectMetaState {
  meta: ProjectMeta | null;
  /** reviewCriteria is normalized to an array. */
  settings: ProjectSettings | null;
  status: LoadStatus;
  error: string | null;

  load: () => Promise<void>;
  /** Resolves the saved meta or an Italian error message (shown by the form). */
  saveMeta: (meta: ProjectMeta) => Promise<{ meta: ProjectMeta } | { error: string }>;
  saveSettings: (
    settings: ProjectSettings,
  ) => Promise<{ settings: ProjectSettings } | { error: string }>;
  reset: () => void;
}

/** Bumped on reset: answers from the previous project are dropped. */
let epoch = 0;

function normalizeSettings(s: ProjectSettings): ProjectSettings {
  return { ...s, reviewCriteria: s.reviewCriteria ?? [] };
}

export const useProjectMetaStore = create<ProjectMetaState>()((set) => ({
  meta: null,
  settings: null,
  status: "idle",
  error: null,

  load: async () => {
    const e = epoch;
    set({ status: "loading", error: null });
    try {
      const [meta, settings] = await Promise.all([
        ProjectService.GetProjectMeta(),
        ProjectService.GetProjectSettings(),
      ]);
      if (e !== epoch) return;
      set({ meta, settings: normalizeSettings(settings), status: "ready" });
    } catch (err) {
      if (e === epoch) set({ status: "error", error: userMessage(err) });
    }
  },

  saveMeta: async (input) => {
    const e = epoch;
    try {
      const meta = await ProjectService.UpdateProjectMeta(input);
      if (e !== epoch) return { error: "Il progetto è cambiato: il salvataggio è stato ignorato." };
      set({ meta });
      return { meta };
    } catch (err) {
      return { error: userMessage(err) };
    }
  },

  saveSettings: async (input) => {
    const e = epoch;
    try {
      const settings = normalizeSettings(await ProjectService.UpdateProjectSettings(input));
      if (e !== epoch) return { error: "Il progetto è cambiato: il salvataggio è stato ignorato." };
      set({ settings });
      return { settings };
    } catch (err) {
      return { error: userMessage(err) };
    }
  },

  reset: () => {
    epoch++;
    set({ meta: null, settings: null, status: "idle", error: null });
  },
}));
