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
 *
 * The scene metadata edited in the Inspector live here too, because they
 * must be saved with the same discipline (never lost on a scene switch):
 *  - the beat is saved 1 s after the last edit (UpdateNode) and flushed with
 *    the draft (blur, scene switch, project close, app flush);
 *  - title, editorial status and Story Bible tags are saved at once.
 */
import { create } from "zustand";
import { ProjectService, SceneStatus, StudioService, type Draft, type Node } from "../lib/backend";
import { errorCode, messageForCode, userMessage } from "../lib/errors";
import { findNode } from "../features/navigator/treeOps";
import { useStatsStore } from "./statsStore";
import { useSummaryStore } from "./summaryStore";
import { useTreeStore } from "./treeStore";

/** Inactivity before an autosave (FR-04, NFR resilience). */
export const AUTOSAVE_DELAY_MS = 3000;
/** Inactivity before the beat is saved (Inspector). */
export const BEAT_SAVE_DELAY_MS = 1000;

export type SaveStatus = "saved" | "saving" | "dirty" | "error";
export type LoadStatus = "idle" | "loading" | "ready" | "error";
export type BeatStatus = "saved" | "dirty" | "saving" | "error";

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
  /** Epoch ms of the last successful draft save (status bar «Salvato Xs fa»); null until one happens. */
  savedAt: number | null;
  conflict: ConflictState | null;
  notice: VersionNotice | null;
  /** Story Bible entries tagged on the open scene. */
  bibleIds: string[];
  beatStatus: BeatStatus;
  beatError: string | null;
  /** Last failure of a title, status or tag change (Italian message). */
  metaError: string | null;
  /** ApproveScene is running (the Approva button is disabled). */
  approving: boolean;
  /** Bumped when a revision may have been created: the Inspector reloads its list. */
  revisionsVersion: number;
  /**
   * The AI is generating or its proposal awaits a decision (ADR 0003): the
   * editor is read-only and the autosave is suspended. Driven by pipelineStore.
   */
  locked: boolean;
  /** True when the beat (as typed, saved or not) is empty: «Genera» needs a beat. */
  beatEmpty: boolean;

  /** Opens a scene (saving the current one first). False if it could not switch. */
  openScene: (id: string) => Promise<boolean>;
  /** Called by the editor on every change. key = the editorKey it was mounted with. */
  setContent: (md: string, key: number) => void;
  /**
   * Reads the text the editor holds right now into the autosave machine (Milkdown
   * reports with a 200 ms debounce). «Genera» calls it before locking the editor.
   */
  captureEditor: () => void;
  /** The editor (or the autosave machine) holds text that is not saved. */
  hasUnsavedLocalText: () => boolean;
  /** A revision of this scene may have been created: the Inspector reloads its list. */
  bumpRevisions: (sceneId: string) => void;
  /** Called by the editor once created, with the canonical form of the loaded text. */
  setBaseline: (canonical: string, key: number) => void;
  /** Saves pending text and beat now. Resolves true when nothing is left unsaved. */
  flush: () => Promise<boolean>;
  /** Inspector: the beat changed; it is saved after a short pause. */
  setBeat: (text: string) => void;
  /** Saves the pending beat now. */
  flushBeat: () => Promise<boolean>;
  saveTitle: (title: string) => Promise<boolean>;
  /**
   * Changes the editorial status (the draft is saved first). «Approvata» goes through
   * approve(): ApproveScene is the only way to approve (ADR 0016).
   */
  setStatus: (status: SceneStatus) => Promise<boolean>;
  /**
   * ApproveScene on the active revision: the status becomes Approvata, the text is
   * frozen and the Summarizer starts (followed by summaryStore). False on failure,
   * with the reason in metaError.
   */
  approve: () => Promise<boolean>;
  /** Tags or untags a Story Bible entry on the open scene. */
  linkBible: (bibleId: string, linked: boolean) => Promise<boolean>;
  /** A Story Bible entry was deleted: the backend removed its links. */
  dropBibleId: (bibleId: string) => void;
  clearMetaError: () => void;
  /** «Salva versione»: flushes the draft, then SnapshotScene. */
  saveVersion: () => Promise<void>;
  resolveConflict: (choice: "local" | "remote") => Promise<void>;
  dismissConflict: () => void;
  dismissNotice: () => void;
  /** Locks or unlocks the draft for an AI job; unlocking re-arms a pending autosave. */
  setLocked: (locked: boolean) => void;
  /**
   * The author accepted a proposal (AcceptMerge): the editor is rebuilt with the
   * returned draft and the revision becomes the active one.
   */
  applyAcceptedDraft: (draft: Draft, activeRevisionId: string) => void;
  /** Reloads the open scene from the project (after stale_base). Resolves false on failure. */
  reloadScene: () => Promise<boolean>;
  /** Shows a notice in the editor (snackbar). */
  announce: (kind: VersionNotice["kind"], text: string) => void;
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
/** Beat typed in the Inspector and not yet saved. */
let pendingBeat: { sceneId: string; text: string } | null = null;
let beatTimer: ReturnType<typeof setTimeout> | null = null;
let beatInflight: Promise<SaveResult> | null = null;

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

function clearBeatTimer() {
  if (beatTimer !== null) {
    clearTimeout(beatTimer);
    beatTimer = null;
  }
}

const INITIAL = {
  bibleIds: [] as string[],
  beatStatus: "saved" as BeatStatus,
  beatError: null,
  metaError: null,
  approving: false,
  sceneId: null,
  node: null,
  loadStatus: "idle" as LoadStatus,
  loadError: null,
  loadedContent: "",
  draftVersion: 0,
  saveStatus: "saved" as SaveStatus,
  saveError: null,
  savedAt: null as number | null,
  conflict: null,
  locked: false,
  beatEmpty: true,
};

export const useSceneStore = create<SceneState>()((set, get) => {
  function scheduleSave() {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      // Autosave is suspended while an AI job holds the draft; unlocking re-arms it.
      if (get().locked) return;
      void flushDraft();
    }, AUTOSAVE_DELAY_MS);
  }

  function scheduleBeat() {
    clearBeatTimer();
    beatTimer = setTimeout(() => {
      beatTimer = null;
      void flushBeat();
    }, BEAT_SAVE_DELAY_MS);
  }

  function startBeatSave(p: { sceneId: string; text: string }): Promise<SaveResult> {
    const e = epoch;
    set({ beatStatus: "saving", beatError: null });
    const run = async (): Promise<SaveResult> => {
      try {
        const saved = await ProjectService.UpdateNode({
          id: p.sceneId,
          title: null,
          beatPrompt: p.text,
          status: null,
        });
        if (e !== epoch) return "stale";
        const newer = pendingBeat !== p;
        if (!newer) pendingBeat = null;
        const cur = get().node;
        set({
          // Only the beat comes from the answer: the text the author is typing is not touched.
          node: cur && cur.id === saved.id ? { ...cur, beatPrompt: saved.beatPrompt } : cur,
          beatStatus: newer ? "dirty" : "saved",
          beatError: null,
        });
        if (newer) scheduleBeat();
        void useTreeStore.getState().refresh();
        return "ok";
      } catch (err) {
        if (e !== epoch) return "stale";
        set({ beatStatus: "error", beatError: userMessage(err) });
        return "error";
      }
    };
    const p2: Promise<SaveResult> = run().finally(() => {
      if (beatInflight === p2) beatInflight = null;
    });
    beatInflight = p2;
    return p2;
  }

  const flushBeat = async (): Promise<boolean> => {
    clearBeatTimer();
    for (;;) {
      if (beatInflight) {
        const r = await beatInflight;
        if (r !== "ok") return r === "stale";
        continue;
      }
      const p = pendingBeat;
      if (!p) return true;
      const r = await startBeatSave(p);
      if (r !== "ok") return r === "stale";
    }
  };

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
          savedAt: Date.now(),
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
        set({
          draftVersion: remote.draftVersion,
          saveStatus: "saved",
          saveError: null,
          savedAt: Date.now(),
        });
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

  const flushDraft = async (): Promise<boolean> => {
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

  /** Draft and beat are saved together; both must succeed. */
  const flush = async (): Promise<boolean> => {
    const [draftOk, beatOk] = await Promise.all([flushDraft(), flushBeat()]);
    return draftOk && beatOk;
  };

  /** Runs an Inspector change on the open scene; stale answers are dropped. */
  async function mutateScene(
    op: (id: string) => Promise<void>,
    onError?: (message: string) => string,
  ): Promise<boolean> {
    const id = get().sceneId;
    if (!id || get().loadStatus !== "ready") return false;
    const e = epoch;
    set({ metaError: null });
    try {
      await op(id);
      return e === epoch;
    } catch (err) {
      if (e === epoch) {
        const msg = userMessage(err);
        set({ metaError: onError ? onError(msg) : msg });
      }
      return false;
    }
  }

  return {
    ...INITIAL,
    editorKey: 0,
    notice: null,
    revisionsVersion: 0,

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
      clearBeatTimer();
      pendingBeat = null;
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
          beatEmpty: scene.node.beatPrompt.trim() === "",
          bibleIds: scene.bibleIds ?? [],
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
      // Read-only editor: nothing the author could have typed (flush() reads it right before a lock).
      if (s.locked) return;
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
    flushBeat,

    captureEditor: () => {
      if (editorSource) get().setContent(editorSource.read(), editorSource.key);
    },

    hasUnsavedLocalText: () => {
      const s = get();
      if (!s.sceneId || s.loadStatus !== "ready") return false;
      const norm = (t: string) => t.replace(/\s+$/, "");
      const live = editorSource && editorSource.key === s.editorKey ? editorSource.read() : content;
      return norm(live) !== norm(savedContent) || norm(content) !== norm(savedContent);
    },

    bumpRevisions: (sceneId) => {
      if (get().sceneId === sceneId) set({ revisionsVersion: get().revisionsVersion + 1 });
    },

    setBeat: (text) => {
      const s = get();
      if (!s.sceneId || s.loadStatus !== "ready") return;
      pendingBeat = { sceneId: s.sceneId, text };
      const empty = text.trim() === "";
      if (s.beatEmpty !== empty) set({ beatEmpty: empty });
      if (s.node && text === s.node.beatPrompt && !beatInflight) {
        // Back to the stored beat: nothing to write.
        pendingBeat = null;
        clearBeatTimer();
        if (s.beatStatus !== "saved") set({ beatStatus: "saved", beatError: null });
        return;
      }
      if (s.beatStatus !== "dirty" && s.beatStatus !== "saving") {
        set({ beatStatus: "dirty", beatError: null });
      }
      scheduleBeat();
    },

    saveTitle: (title) =>
      mutateScene(async (id) => {
        const saved = await ProjectService.UpdateNode({
          id,
          title,
          beatPrompt: null,
          status: null,
        });
        if (get().sceneId !== id) return;
        const cur = get().node;
        set({ node: cur ? { ...cur, title: saved.title } : saved });
        void useTreeStore.getState().refresh();
      }),

    approve: async () => {
      const id = get().sceneId;
      if (!id || get().loadStatus !== "ready" || get().approving) return false;
      // Approving freezes the stored draft: it must be up to date.
      if (!(await flush())) {
        set({
          metaError:
            "Il testo della scena non è stato salvato: la scena non è stata approvata. Riprova quando il salvataggio riesce.",
        });
        return false;
      }
      if (get().sceneId !== id) return false;
      const e = epoch;
      set({ metaError: null, approving: true });
      try {
        const res = await StudioService.ApproveScene(id, get().node?.activeRevisionId ?? "");
        if (e !== epoch) return false;
        useSummaryStore.getState().track(id, res.summaryJobId);
        if (get().sceneId === id) {
          const cur = get().node;
          set({
            node: cur
              ? {
                  ...cur,
                  status: res.node.status,
                  summary: res.node.summary,
                  activeRevisionId: res.revision.id,
                }
              : res.node,
            revisionsVersion: get().revisionsVersion + 1,
          });
        }
        void useTreeStore.getState().refresh();
        return true;
      } catch (err) {
        if (e !== epoch) return false;
        if (errorCode(err) === "stale_base") {
          set({
            metaError:
              "La revisione attiva è cambiata mentre approvavi: ho ricaricato la scena, controlla il testo e riprova.",
          });
          if (get().sceneId === id) void get().reloadScene();
        } else {
          set({ metaError: userMessage(err) });
        }
        return false;
      } finally {
        if (e === epoch) set({ approving: false });
      }
    },

    setStatus: async (status) => {
      if (!get().sceneId) return false;
      if (status === SceneStatus.StatusApproved) return get().approve();
      // Approving snapshots the stored draft: it must be up to date.
      if (!(await flush())) {
        set({
          metaError:
            "Il testo della scena non è stato salvato: lo stato non è stato cambiato. Riprova quando il salvataggio riesce.",
        });
        return false;
      }
      return mutateScene(async (id) => {
        const saved = await ProjectService.UpdateNode({
          id,
          title: null,
          beatPrompt: null,
          status,
        });
        if (get().sceneId !== id) return;
        const cur = get().node;
        set({
          node: cur
            ? { ...cur, status: saved.status, activeRevisionId: saved.activeRevisionId }
            : saved,
          revisionsVersion: get().revisionsVersion + 1,
        });
        // Leaving «Approvata» drops the summaries (ADR 0008): so goes their feedback.
        useSummaryStore.getState().clear(id);
        void useTreeStore.getState().refresh();
      });
    },

    linkBible: (bibleId, linked) =>
      mutateScene(async (id) => {
        await ProjectService.LinkBible(id, bibleId, linked);
        if (get().sceneId !== id) return;
        const ids = get().bibleIds.filter((b) => b !== bibleId);
        set({ bibleIds: linked ? [...ids, bibleId] : ids });
      }),

    dropBibleId: (bibleId) => {
      if (get().bibleIds.includes(bibleId)) {
        set({ bibleIds: get().bibleIds.filter((b) => b !== bibleId) });
      }
    },

    clearMetaError: () => set({ metaError: null }),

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
        set({ revisionsVersion: get().revisionsVersion + 1 });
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

    announce: (kind, text) => set({ notice: { id: ++noticeId, kind, text } }),

    setLocked: (locked) => {
      if (get().locked === locked) return;
      set({ locked });
      if (locked) {
        clearTimer();
      } else if (get().sceneId && get().loadStatus === "ready" && content !== savedContent) {
        scheduleSave();
      }
    },

    applyAcceptedDraft: (draft, activeRevisionId) => {
      const s = get();
      if (s.sceneId !== draft.sceneId) return;
      clearTimer();
      content = draft.contentMd;
      savedContent = content;
      useStatsStore.getState().update(content);
      set({
        node: s.node ? { ...s.node, activeRevisionId } : s.node,
        draftVersion: draft.draftVersion,
        loadedContent: content,
        editorKey: s.editorKey + 1,
        saveStatus: "saved",
        saveError: null,
        savedAt: Date.now(),
        revisionsVersion: s.revisionsVersion + 1,
      });
      void useTreeStore.getState().refresh();
    },

    reloadScene: async () => {
      const id = get().sceneId;
      if (!id) return false;
      const e = epoch;
      try {
        const scene = await ProjectService.GetScene(id);
        if (e !== epoch || get().sceneId !== id) return false;
        clearTimer();
        content = scene.draft.contentMd;
        savedContent = content;
        useStatsStore.getState().update(content);
        const cur = get().node;
        set({
          // The beat is owned by the Inspector (saved with its own timer): keep what it shows.
          node: cur ? { ...scene.node, beatPrompt: cur.beatPrompt } : scene.node,
          bibleIds: scene.bibleIds ?? [],
          draftVersion: scene.draft.draftVersion,
          loadedContent: content,
          editorKey: get().editorKey + 1,
          saveStatus: "saved",
          saveError: null,
          revisionsVersion: get().revisionsVersion + 1,
        });
        void useTreeStore.getState().refresh();
        return true;
      } catch (err) {
        if (e === epoch) set({ metaError: userMessage(err) });
        return false;
      }
    },

    reset: () => {
      epoch++;
      openToken++;
      clearTimer();
      clearBeatTimer();
      pendingBeat = null;
      // A save of the old project that never answers must not block the next one.
      inflight = null;
      beatInflight = null;
      content = "";
      savedContent = "";
      useStatsStore.getState().reset();
      set({ ...INITIAL, notice: null, revisionsVersion: 0 });
    },
  };
});

// The backend moves the status of a scene by itself (in_review when the Reviewer starts,
// needs_revision after a generation on an approved scene, summaries cleared: ADR 0015):
// the open scene follows the tree it reloads, so the Inspector never shows a stale status.
useTreeStore.subscribe((s) => {
  const cur = useSceneStore.getState();
  if (!cur.sceneId || !cur.node) return;
  const n = findNode(s.tree, cur.sceneId);
  if (!n || (n.status === cur.node.status && n.summary === cur.node.summary)) return;
  if (n.status !== SceneStatus.StatusApproved) useSummaryStore.getState().clear(cur.sceneId);
  useSceneStore.setState({ node: { ...cur.node, status: n.status, summary: n.summary } });
});
