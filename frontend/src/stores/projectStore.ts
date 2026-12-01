import { create } from "zustand";
import { ProjectService, type RecentProject } from "../lib/backend";
import { userMessage } from "../lib/errors";
import { useBibleStore } from "./bibleStore";
import { usePipelineStore } from "./pipelineStore";
import { useProjectMetaStore } from "./projectMetaStore";
import { useRevisionsStore } from "./revisionsStore";
import { useSceneStore } from "./sceneStore";
import { useExportStore } from "./exportStore";
import { useSearchStore } from "./searchStore";
import { useStatsStore } from "./statsStore";
import { useTreeStore } from "./treeStore";
import { confirmUnsavedForms } from "./unsavedStore";
import { useUiStore } from "./uiStore";

export interface OpenProjectInfo {
  path: string;
  title: string;
}

interface PendingCreate {
  path: string;
  suggestedTitle: string;
}

interface ProjectState {
  /** False until the first check of the backend state is done. */
  booted: boolean;
  project: OpenProjectInfo | null;
  /** Bumped when the project changes: the workspace is remounted. */
  generation: number;
  recent: RecentProject[];
  recentLoading: boolean;
  busy: boolean;
  error: string | null;
  /** Path chosen in the native dialog, waiting for the project title. */
  pendingCreate: PendingCreate | null;

  boot: () => Promise<void>;
  loadRecent: () => Promise<void>;
  removeRecent: (path: string) => Promise<void>;
  openPath: (path: string) => Promise<boolean>;
  openWithDialog: () => Promise<void>;
  /** Shows the native save dialog; the title is then asked by a dialog. */
  beginCreate: () => Promise<void>;
  cancelCreate: () => void;
  createProject: (path: string, title: string) => Promise<boolean>;
  closeProject: () => Promise<boolean>;
  /** Applies soniae:project:changed (or the answer of Create/Open). */
  applyChanged: (open: boolean, path: string, title: string) => void;
  clearError: () => void;
  /** The project title changed (UpdateProjectMeta): the top bar follows. */
  setTitle: (title: string) => void;
}

/** Default project title from a file path: file name without extension. */
export function titleFromPath(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? "";
  return base.replace(/\.soniae$/i, "");
}

/** Drops everything that belongs to the previous project. */
function resetWorkspace() {
  // The backend cancels the jobs of the closed project: drop their state first.
  usePipelineStore.getState().reset();
  useSceneStore.getState().reset();
  useTreeStore.getState().reset();
  useStatsStore.getState().reset();
  useBibleStore.getState().reset();
  useProjectMetaStore.getState().reset();
  useRevisionsStore.getState().reset();
  useSearchStore.getState().reset();
  useExportStore.getState().reset();
  useUiStore.getState().reset();
}

export const useProjectStore = create<ProjectState>()((set, get) => {
  /**
   * Saves the open scene before the backend closes or replaces the project, then
   * asks what to do with the forms (Story Bible, Project, settings) that hold
   * unsaved edits. False: the operation must not go on (an error is shown when
   * the text could not be saved; a canceled dialog is silent).
   */
  async function saveBeforeLeaving(): Promise<boolean> {
    if (!get().project) return true;
    const ok = await useSceneStore.getState().flush();
    if (!ok) {
      set({
        error:
          "Il testo della scena aperta non è stato salvato: operazione annullata per non perdere modifiche.",
      });
      return false;
    }
    return confirmUnsavedForms();
  }

  async function run(op: () => Promise<{ path: string; title: string }>): Promise<boolean> {
    set({ busy: true, error: null });
    try {
      const r = await op();
      get().applyChanged(true, r.path, r.title);
      return true;
    } catch (err) {
      set({ error: userMessage(err) });
      // A refused open leaves the current project open; the recents may have changed.
      return false;
    } finally {
      set({ busy: false });
    }
  }

  return {
    booted: false,
    project: null,
    generation: 0,
    recent: [],
    recentLoading: false,
    busy: false,
    error: null,
    pendingCreate: null,

    boot: async () => {
      try {
        // null: no project open (not an error, unlike GetProjectMeta). Already open
        // means the WebView was reloaded: path and title are known.
        const info = await ProjectService.GetOpenProject();
        if (info && !get().project) set({ project: { path: info.path, title: info.title } });
      } catch (err) {
        set({ error: userMessage(err) });
      }
      set({ booted: true });
      if (get().project) await usePipelineStore.getState().restore();
      else await get().loadRecent();
    },

    loadRecent: async () => {
      set({ recentLoading: true });
      try {
        const list = await ProjectService.ListRecentProjects();
        set({ recent: list ?? [] });
      } catch (err) {
        set({ error: userMessage(err) });
      } finally {
        set({ recentLoading: false });
      }
    },

    removeRecent: async (path) => {
      try {
        await ProjectService.RemoveRecentProject(path);
        set((s) => ({ recent: s.recent.filter((r) => r.path !== path) }));
      } catch (err) {
        set({ error: userMessage(err) });
      }
    },

    openPath: async (path) => {
      if (!(await saveBeforeLeaving())) return false;
      const ok = await run(async () => {
        const meta = await ProjectService.OpenProject(path);
        return { path, title: meta.title };
      });
      if (!ok) void get().loadRecent();
      return ok;
    },

    openWithDialog: async () => {
      try {
        const path = await ProjectService.ChooseProjectToOpen();
        if (!path) return;
        await get().openPath(path);
      } catch (err) {
        set({ error: userMessage(err) });
      }
    },

    beginCreate: async () => {
      set({ error: null });
      try {
        const path = await ProjectService.ChooseProjectToCreate("Nuovo progetto");
        if (!path) return;
        set({ pendingCreate: { path, suggestedTitle: titleFromPath(path) || "Nuovo progetto" } });
      } catch (err) {
        set({ error: userMessage(err) });
      }
    },

    cancelCreate: () => set({ pendingCreate: null }),

    createProject: async (path, title) => {
      if (!(await saveBeforeLeaving())) return false;
      // The backend appends the extension when missing: use its final path.
      const finalPath = /\.soniae$/i.test(path) ? path : `${path}.soniae`;
      const ok = await run(async () => {
        const meta = await ProjectService.CreateProject(finalPath, title);
        return { path: finalPath, title: meta.title };
      });
      if (ok) set({ pendingCreate: null });
      return ok;
    },

    closeProject: async () => {
      if (!get().project) return true;
      if (!(await saveBeforeLeaving())) return false;
      set({ busy: true, error: null });
      try {
        await ProjectService.CloseProject();
        get().applyChanged(false, "", "");
        return true;
      } catch (err) {
        set({ error: userMessage(err) });
        return false;
      } finally {
        set({ busy: false });
      }
    },

    applyChanged: (open, path, title) => {
      const prev = get().project;
      if (!open) {
        if (prev) resetWorkspace();
        set({
          project: null,
          generation: get().generation + 1,
          pendingCreate: null,
        });
        void get().loadRecent();
        return;
      }
      // A different path means a different project: drop the old workspace. The same
      // path with another title is the same project (rename).
      const changed = !prev || prev.path !== path;
      if (changed) {
        resetWorkspace();
        set({ generation: get().generation + 1 });
      }
      set({ project: { path, title }, error: null });
    },

    clearError: () => set({ error: null }),

    setTitle: (title) => set((s) => (s.project ? { project: { ...s.project, title } } : {})),
  };
});
