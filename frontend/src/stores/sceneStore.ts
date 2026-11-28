/**
 * The scene open in the editor and its autosave (ADR 0004).
 *
 * The author's text is never lost: unsaved text lives in module variables
 * (`content`), outside Zustand, so typing does not re-render subscribers;
 * only status changes reach the store. Rules:
 *  - SaveDraft runs 3 s after the last edit, with expectedVersion = the last
 *    draftVersion seen; one save in flight at a time, the latest text is
 *    saved after it;
 *  - flush() saves now (editor blur, scene switch, project close, menu
 *    actions, soniae:app:flush);
 *  - on draft_conflict the local text is kept and the author chooses.
 */
import { create } from "zustand";
import { ProjectService, type Draft, type Node } from "../lib/backend";
import { errorCode, messageForCode, userMessage } from "../lib/errors";
import { useStatsStore } from "./statsStore";
import { useTreeStore } from "./treeStore";

/** Inactivity before an autosave (FR-04, NFR resilience). */
export const AUTOSAVE_DELAY_MS = 3000;

export type SaveStatus = "saved" | "saving" | "dirty" | "error";
export type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface ConflictState {
  /** The author's text at the time of the conflict: never discarded silently. */
  localContent: string;
  /** The draft now stored in the project. */
  remote: Draft;
  /** "remote": the stored version was loaded; the local text stays copyable. */
  resolution: "pending" | "remote";
}

export interface VersionNotice {
  id: number;
  kind: "success" | "error";
  text: string;
}

interface SceneState {
  sceneId: string | null;
  node: Node | null;
  loadStatus: LoadStatus;
  loadError: string | null;
  /** Text handed to the editor when it mounts (not updated while typing). */
  loadedContent: string;
  /** Changes every time the editor must be rebuilt with new content. */
  editorKey: number;
  draftVersion: number;
  saveStatus: SaveStatus;
  saveError: string | null;
  conflict: ConflictState | null;
  notice: VersionNotice | null;

  /** Opens a scene (saving the current one first). False if it could not switch. */
  openScene: (id: string) => Promise<boolean>;
  /** Called by the editor on every change. key = the editorKey it was mounted with. */
  setContent: (md: string, key: number) => void;
  /** Called by the editor once created, with the canonical form of the loaded text. */
  setBaseline: (canonical: string, key: number) => void;
  /** Saves pending text now. Resolves true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** «Salva versione»: flushes the draft, then SnapshotScene. */
  saveVersion: () => Promise<void>;
  resolveConflict: (choice: "local" | "remote") => Promise<void>;
  dismissConflict: () => void;
  dismissNotice: () => void;
  /** Drops the open scene without saving (project changed or closed). */
  reset: () => void;
}

type SaveResult = "ok" | "conflict" | "error" | "stale";

// Non-reactive state of the autosave machine.
let content = "";
let savedContent = "";
let timer: ReturnType<typeof setTimeout> | null = null;
let inflight: Promise<SaveResult> | null = null;
/** Bumped whenever the scene context changes: late answers are dropped. */
let epoch = 0;
let openToken = 0;
let noticeId = 0;

/**
 * Milkdown reports changes with a 200 ms debounce. The mounted editor
 * registers a way to read its current text, so flush() never misses the last
 * keystrokes.
 */
let editorSource: { key: number; read: () => string } | null = null;

/** Registers the text source of the mounted editor; returns the unregister function. */
export function registerEditorSource(key: number, read: () => string): () => void {
  const src = { key, read };
  editorSource = src;
  return () => {
    if (editorSource === src) editorSource = null;
  };
}

function clearTimer() {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

const INITIAL = {
  sceneId: null,
  node: null,
  loadStatus: "idle" as LoadStatus,
  loadError: null,
  loadedContent: "",
  draftVersion: 0,
  saveStatus: "saved" as SaveStatus,
  saveError: null,
  conflict: null,
};

export const useSceneStore = create<SceneState>()((set, get) => {
  function scheduleSave() {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      void get().flush();
    }, AUTOSAVE_DELAY_MS);
  }

  function startSave(): Promise<SaveResult> {
    const e = epoch;
    const { sceneId, draftVersion } = get();
    const text = content;
    set({ saveStatus: "saving", saveError: null });

    const run = async (): Promise<SaveResult> => {
      try {
        const draft = await ProjectService.SaveDraft({
          sceneId: sceneId as string,
          contentMd: text,
          expectedVersion: draftVersion,
        });
        if (e !== epoch) return "stale";
        savedContent = text;
        const more = content !== savedContent;
        set({
          draftVersion: draft.draftVersion,
          saveStatus: more ? "dirty" : "saved",
          saveError: null,
        });
        if (more) scheduleSave();
        void useTreeStore.getState().refresh();
        return "ok";
      } catch (err) {
        if (e !== epoch) return "stale";
        if (errorCode(err) === "draft_conflict") return handleConflict(e, sceneId as string);
        set({ saveStatus: "error", saveError: userMessage(err) });
        return "error";
      }
    };
    // finally() is always asynchronous: the guard is cleared only after the
    // promise is stored, even if run() settles without awaiting.
    const p: Promise<SaveResult> = run().finally(() => {
      if (inflight === p) inflight = null;
    });
    inflight = p;
    return p;
  }

  /** The stored draft changed under us: keep the local text and ask the author. */
  async function handleConflict(e: number, sceneId: string): Promise<SaveResult> {
    try {
      const scene = await ProjectService.GetScene(sceneId);
      if (e !== epoch) return "stale";
      const remote = scene.draft;
      if (remote.contentMd === content) {
        // Someone saved the very same text: just adopt the new version.
        savedContent = content;
        set({ draftVersion: remote.draftVersion, saveStatus: "saved", saveError: null });
        return "ok";
      }
      set({
        saveStatus: "error",
        saveError: messageForCode("draft_conflict"),
        conflict: { localContent: content, remote, resolution: "pending" },
      });
      return "conflict";
    } catch (err) {
      if (e !== epoch) return "stale";
      set({ saveStatus: "error", saveError: userMessage(err) });
      return "error";
    }
  }

  const flush = async (): Promise<boolean> => {
    clearTimer();
    if (editorSource) get().setContent(editorSource.read(), editorSource.key);
    for (;;) {
      const s = get();
      if (!s.sceneId || s.loadStatus !== "ready") return true;
      if (inflight) {
        const r = await inflight;
        if (r !== "ok") return r === "stale";
        continue;
      }
      if (s.conflict) return false;
      if (content === savedContent) return true;
      clearTimer();
      const r = await startSave();
      if (r !== "ok") return r === "stale";
    }
  };

  return {
    ...INITIAL,
    editorKey: 0,
    notice: null,

    openScene: async (id) => {
      const cur = get();
      if (cur.sceneId === id && cur.loadStatus !== "error") return true;
      const token = ++openToken;
      // The current text must be safe before leaving the scene.
      if (!(await flush())) {
        if (token === openToken) {
          set({
            notice: {
              id: ++noticeId,
              kind: "error",
              text: "Il testo della scena corrente non è stato salvato: la scena non è stata cambiata.",
            },
          });
        }
        return false;
      }
      if (token !== openToken) return false;

      epoch++;
      clearTimer();
      content = "";
      savedContent = "";
      useStatsStore.getState().reset();
      set({ ...INITIAL, sceneId: id, loadStatus: "loading" });
      const e = epoch;
      try {
        const scene = await ProjectService.GetScene(id);
        if (e !== epoch || token !== openToken) return false;
        content = scene.draft.contentMd;
        savedContent = content;
        useStatsStore.getState().update(content);
        set({
          node: scene.node,
          loadStatus: "ready",
          loadedContent: content,
          draftVersion: scene.draft.draftVersion,
          editorKey: get().editorKey + 1,
        });
        return true;
      } catch (err) {
        if (e === epoch) set({ loadStatus: "error", loadError: userMessage(err) });
        return false;
      }
    },

    setContent: (md, key) => {
      const s = get();
      if (key !== s.editorKey || !s.sceneId || s.loadStatus !== "ready" || s.conflict) return;
      content = md;
      useStatsStore.getState().schedule(md);
      if (md === savedContent) {
        // Back to the saved text: nothing to write.
        if (!inflight) {
          clearTimer();
          if (s.saveStatus !== "saved") set({ saveStatus: "saved", saveError: null });
        }
        return;
      }
      if (s.saveStatus !== "saving" && s.saveStatus !== "dirty") {
        set({ saveStatus: "dirty", saveError: null });
      }
      scheduleSave();
    },

    setBaseline: (canonical, key) => {
      const s = get();
      if (key !== s.editorKey || !s.sceneId || s.loadStatus !== "ready") return;
      // Only while the author has not typed: the loaded text and its
      // canonical form count as the same text, so opening a scene never saves.
      if (content !== s.loadedContent && content !== canonical) return;
      content = canonical;
      if (savedContent === s.loadedContent) savedContent = canonical;
    },

    flush,

    saveVersion: async () => {
      const id = get().sceneId;
      if (!id) return;
      const note = (kind: VersionNotice["kind"], text: string) =>
        set({ notice: { id: ++noticeId, kind, text } });
      if (!(await flush())) {
        note("error", "Salvataggio della bozza non riuscito: la versione non è stata creata.");
        return;
      }
      if (get().sceneId !== id) return;
      try {
        const rev = await ProjectService.SnapshotScene(id);
        if (get().sceneId !== id) return;
        note("success", `Versione ${rev.versionNum} salvata.`);
        void useTreeStore.getState().refresh();
      } catch (err) {
        if (get().sceneId === id) note("error", userMessage(err));
      }
    },

    resolveConflict: async (choice) => {
      const c = get().conflict;
      if (!c || c.resolution !== "pending") return;
      if (choice === "local") {
        // Keep the author's text: save it on top of the stored version.
        savedContent = c.remote.contentMd;
        set({
          draftVersion: c.remote.draftVersion,
          conflict: null,
          saveStatus: content === savedContent ? "saved" : "dirty",
          saveError: null,
        });
        await flush();
        return;
      }
      // Use the stored version; the local text stays in the dialog to copy.
      clearTimer();
      content = c.remote.contentMd;
      savedContent = content;
      useStatsStore.getState().update(content);
      set({
        draftVersion: c.remote.draftVersion,
        loadedContent: content,
        editorKey: get().editorKey + 1,
        saveStatus: "saved",
        saveError: null,
        conflict: { ...c, resolution: "remote" },
      });
    },

    dismissConflict: () => {
      if (get().conflict?.resolution === "remote") set({ conflict: null });
    },

    dismissNotice: () => set({ notice: null }),

    reset: () => {
      epoch++;
      openToken++;
      clearTimer();
      content = "";
      savedContent = "";
      useStatsStore.getState().reset();
      set({ ...INITIAL, notice: null });
    },
  };
});
