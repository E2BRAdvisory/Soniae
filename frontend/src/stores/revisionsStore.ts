/**
 * Revision history of the scene shown in the Inspector (FR-04, ADR 0007): the list
 * (without text), the text of the revisions read on demand, the preview/compare dialog
 * and the restore of an old revision.
 *
 * Rules:
 *  - only the newest list request writes (seq); a different scene starts from an empty
 *    list and closes the dialog, a reload of the same one keeps showing the old list;
 *  - revisions are immutable: their text is cached by id (bounded) and read once;
 *    reset() (project change) drops the cache and ignores the reads still in flight;
 *  - restoring saves the open draft first, then asks the backend with the active revision
 *    the author saw (RestoreRevision): the backend answers stale_base if the draft moved on.
 */
import { create } from "zustand";
import { ProjectService, StudioService, type RevisionSummary } from "../lib/backend";
import { errorCode, userMessage } from "../lib/errors";
import { useSceneStore } from "./sceneStore";

type LoadStatus = "idle" | "loading" | "ready" | "error";

/** What the revision dialog shows: one revision, or two side by side. */
export type RevisionDialog =
  { kind: "preview"; revisionId: string } | { kind: "compare"; baseId: string; otherId: string };

export const RESTORE_UNSAVED_TEXT =
  "Il testo della scena non è stato salvato: la versione non è stata ripristinata. Controlla lo stato di salvataggio nell'editor.";
export const RESTORE_STALE_TEXT =
  "La bozza è cambiata dopo l'apertura della cronologia: l'ho ricaricata. Controlla il testo e ripeti il ripristino.";
export const RESTORE_BUSY_TEXT =
  "Sulla scena c'è una generazione in corso: ripristina la versione quando è finita.";

interface RevisionsState {
  sceneId: string | null;
  items: RevisionSummary[];
  status: LoadStatus;
  error: string | null;
  dialog: RevisionDialog | null;
  restoring: boolean;
  /** Why the last restore failed (Italian), shown under the list. */
  restoreError: string | null;
  load: (sceneId: string) => Promise<void>;
  /** The text of a revision: cached, or read from the backend. Rejects with the binding error. */
  fetchContent: (revisionId: string) => Promise<string>;
  openPreview: (revisionId: string) => void;
  openCompare: (baseId: string, otherId: string) => void;
  /** Changes one side of the open comparison. */
  setCompareSide: (side: "base" | "other", revisionId: string) => void;
  closeDialog: () => void;
  /** Restores an old revision as the current text. Resolves true when done. */
  restore: (revisionId: string) => Promise<boolean>;
  clearRestoreError: () => void;
  reset: () => void;
}

/** Only the newest request may write: scene changes and reloads race. */
let seq = 0;
/** Bumped by reset(): reads started in a previous project are dropped. */
let epoch = 0;

const CACHE_LIMIT = 40;
const cache = new Map<string, string>();
const inflight = new Map<string, Promise<string>>();

/** The text of a revision when it is already known (no read). */
export function peekRevisionContent(revisionId: string): string | undefined {
  return cache.get(revisionId);
}

function remember(revisionId: string, text: string) {
  cache.delete(revisionId);
  cache.set(revisionId, text);
  if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
}

export const useRevisionsStore = create<RevisionsState>()((set, get) => ({
  sceneId: null,
  items: [],
  status: "idle",
  error: null,
  dialog: null,
  restoring: false,
  restoreError: null,

  load: async (sceneId) => {
    const mine = ++seq;
    // A different scene starts from an empty list; a reload keeps showing the old one.
    if (get().sceneId !== sceneId) {
      set({
        sceneId,
        items: [],
        status: "loading",
        error: null,
        dialog: null,
        restoreError: null,
      });
    } else {
      set({ error: null });
    }
    try {
      const list = await ProjectService.ListRevisions(sceneId);
      if (mine !== seq) return;
      set({ items: list ?? [], status: "ready" });
    } catch (err) {
      if (mine === seq) set({ status: "error", error: userMessage(err) });
    }
  },

  fetchContent: (revisionId) => {
    const hit = cache.get(revisionId);
    if (hit !== undefined) return Promise.resolve(hit);
    const pending = inflight.get(revisionId);
    if (pending) return pending;
    const e = epoch;
    const p = ProjectService.GetRevision(revisionId)
      .then((rev) => {
        if (e === epoch) remember(revisionId, rev.contentMd);
        return rev.contentMd;
      })
      .finally(() => {
        if (inflight.get(revisionId) === p) inflight.delete(revisionId);
      });
    inflight.set(revisionId, p);
    return p;
  },

  openPreview: (revisionId) => set({ dialog: { kind: "preview", revisionId } }),
  openCompare: (baseId, otherId) => set({ dialog: { kind: "compare", baseId, otherId } }),
  setCompareSide: (side, revisionId) =>
    set((s) =>
      s.dialog?.kind === "compare"
        ? { dialog: { ...s.dialog, [side === "base" ? "baseId" : "otherId"]: revisionId } }
        : s,
    ),
  closeDialog: () => set({ dialog: null }),

  restore: async (revisionId) => {
    const scene = useSceneStore.getState();
    const sceneId = scene.sceneId;
    if (!sceneId || get().restoring) return false;
    const e = epoch;
    const stillHere = () => e === epoch && useSceneStore.getState().sceneId === sceneId;
    set({ restoring: true, restoreError: null });
    const fail = (message: string) => {
      if (e === epoch) set({ restoring: false, restoreError: message });
      return false;
    };
    try {
      // The text the author sees must be stored before it is replaced.
      if (!(await scene.flush())) return fail(RESTORE_UNSAVED_TEXT);
      if (!stillHere()) {
        if (e === epoch) set({ restoring: false });
        return false;
      }
      const current = useSceneStore.getState();
      const res = await StudioService.RestoreRevision(
        sceneId,
        revisionId,
        current.node?.activeRevisionId ?? "",
      );
      if (e !== epoch) return false;
      set({ restoring: false, dialog: null });
      if (stillHere()) {
        const versionNum = get().items.find((r) => r.id === revisionId)?.versionNum;
        current.applyAcceptedDraft(res.draft, res.revision.id);
        current.announce(
          "success",
          versionNum
            ? `Versione v${versionNum} ripristinata: la bozza è aggiornata.`
            : "Versione ripristinata: la bozza è aggiornata.",
        );
      }
      return true;
    } catch (err) {
      if (e !== epoch) return false;
      const code = errorCode(err);
      if (code === "stale_base") {
        if (stillHere()) void useSceneStore.getState().reloadScene();
        return fail(RESTORE_STALE_TEXT);
      }
      if (code === "scene_busy") return fail(RESTORE_BUSY_TEXT);
      return fail(userMessage(err));
    }
  },

  clearRestoreError: () => set({ restoreError: null }),

  reset: () => {
    seq++;
    epoch++;
    cache.clear();
    inflight.clear();
    set({
      sceneId: null,
      items: [],
      status: "idle",
      error: null,
      dialog: null,
      restoring: false,
      restoreError: null,
    });
  },
}));
