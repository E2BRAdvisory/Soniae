/**
 * Global full-text search (FR-01.4, FTS5 in the backend): the dialog state, the results and the jump
 * to a scene.
 *
 * Rules:
 *  - typing is debounced (200 ms); every keystroke invalidates the requests in flight
 *    (seq), so an old answer can never replace the results of the text now in the box;
 *  - jumping goes through switchView (which saves the open scene) and openScene (idem): if
 *    the text cannot be saved the dialog stays open and says so;
 *  - the first matched term is highlighted in the editor with the same decoration the Reviewer
 *    quotes use: at once when the scene was already open, or by the editor right after it is
 *    created (pendingHighlight, which expires);
 *  - reset() (project change) drops everything.
 */
import { create } from "zustand";
import { ProjectService, type SearchHit } from "../lib/backend";
import { userMessage } from "../lib/errors";
import { firstMatch } from "../lib/search";
import { switchView } from "../app/viewActions";
import { useReviewerStore } from "./reviewerStore";
import { useSceneStore } from "./sceneStore";
import { useTreeStore } from "./treeStore";

type SearchStatus = "idle" | "loading" | "ready" | "error";

export const SEARCH_DEBOUNCE_MS = 200;
export const SEARCH_LIMIT = 30;
/** A highlight not claimed by an editor within this time is forgotten. */
const PENDING_TTL_MS = 10_000;

export const SEARCH_OPEN_FAILED_TEXT =
  "Non sono riuscito ad aprire la scena: il testo di quella corrente non è stato salvato. Controlla lo stato di salvataggio nell'editor.";

interface SearchState {
  open: boolean;
  query: string;
  results: SearchHit[];
  status: SearchStatus;
  error: string | null;
  /** Index of the highlighted result (keyboard selection). */
  selected: number;
  jumping: boolean;
  openDialog: () => void;
  closeDialog: () => void;
  setQuery: (query: string) => void;
  moveSelection: (delta: number) => void;
  setSelected: (index: number) => void;
  /** Opens the scene of a result in the manuscript view. Resolves true when it opened. */
  jump: (hit: SearchHit) => Promise<boolean>;
  /** The term the editor of `sceneId` has to highlight now, once. */
  takePendingHighlight: (sceneId: string | null) => string | null;
  reset: () => void;
}

let seq = 0;
/** Bumped when the dialog closes or the project changes: a jump in flight gives up. */
let epoch = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let pending: { sceneId: string; quote: string; at: number } | null = null;

function clearTimer() {
  if (timer) clearTimeout(timer);
  timer = null;
}

export const useSearchStore = create<SearchState>()((set, get) => {
  async function run(query: string, mine: number) {
    try {
      const hits = await ProjectService.Search(query, SEARCH_LIMIT);
      if (mine !== seq) return;
      set({ results: hits ?? [], status: "ready", error: null, selected: 0 });
    } catch (err) {
      if (mine === seq) set({ results: [], status: "error", error: userMessage(err) });
    }
  }

  return {
    open: false,
    query: "",
    results: [],
    status: "idle",
    error: null,
    selected: 0,
    jumping: false,

    openDialog: () => {
      if (get().open) return;
      set({ open: true, error: null });
      // The text may have changed since the results were read.
      const q = get().query.trim();
      if (q) {
        const mine = ++seq;
        set({ status: "loading" });
        void run(q, mine);
      }
    },

    closeDialog: () => {
      clearTimer();
      seq++;
      epoch++;
      set({ open: false, jumping: false });
    },

    setQuery: (query) => {
      clearTimer();
      const mine = ++seq;
      const q = query.trim();
      if (q === "") {
        set({ query, results: [], status: "idle", error: null, selected: 0 });
        return;
      }
      set({ query, status: "loading", error: null });
      timer = setTimeout(() => {
        timer = null;
        void run(q, mine);
      }, SEARCH_DEBOUNCE_MS);
    },

    moveSelection: (delta) => {
      const n = get().results.length;
      if (n === 0) return;
      set({ selected: (get().selected + delta + n) % n });
    },

    setSelected: (selected) => set({ selected }),

    jump: async (hit) => {
      if (get().jumping) return false;
      set({ jumping: true, error: null });
      const e = epoch;
      const fail = () => {
        if (e === epoch) set({ jumping: false, error: SEARCH_OPEN_FAILED_TEXT });
        return false;
      };
      if (!(await switchView("manuscript"))) return fail();
      const scene = useSceneStore.getState();
      const alreadyOpen = scene.sceneId === hit.sceneId && scene.loadStatus === "ready";
      if (!(await scene.openScene(hit.sceneId))) return fail();
      if (e !== epoch) return false; // closed or reset meanwhile
      useTreeStore.getState().selectNode(hit.sceneId);
      const term = firstMatch(hit.snippet);
      if (term) {
        if (alreadyOpen) useReviewerStore.getState().requestHighlight([term]);
        else pending = { sceneId: hit.sceneId, quote: term, at: Date.now() };
      }
      get().closeDialog();
      return true;
    },

    takePendingHighlight: (sceneId) => {
      const p = pending;
      if (!p) return null;
      if (Date.now() - p.at > PENDING_TTL_MS) {
        pending = null;
        return null;
      }
      // Only the editor of the scene that was asked for claims the term.
      if (p.sceneId !== sceneId) return null;
      pending = null;
      return p.quote;
    },

    reset: () => {
      clearTimer();
      seq++;
      epoch++;
      pending = null;
      set({
        open: false,
        query: "",
        results: [],
        status: "idle",
        error: null,
        selected: 0,
        jumping: false,
      });
    },
  };
});
