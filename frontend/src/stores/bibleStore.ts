/**
 * Story Bible entries of the open project (FR-01.2). One list with every
 * category; the view groups and filters it. Reset when the project changes.
 */
import { create } from "zustand";
import { ProjectService, type BibleEntry } from "../lib/backend";
import type { EntryCategory } from "../features/bible/schema";
import { userMessage } from "../lib/errors";
import { useSceneStore } from "./sceneStore";

type LoadStatus = "idle" | "loading" | "ready" | "error";

/** What the editor shows: an existing entry, a new one of a category, or nothing. */
export type BibleTarget = { id: string } | { create: EntryCategory } | null;

/** Input of a save: the details are a JSON object. */
export interface SaveEntryInput {
  id: string;
  category: EntryCategory;
  name: string;
  summary: string;
  details: Record<string, unknown>;
}

interface BibleState {
  entries: BibleEntry[];
  status: LoadStatus;
  /** Italian message of the last failed list or delete (save errors go to the editor). */
  error: string | null;
  target: BibleTarget;
  /** The editor has unsaved changes (it reports them). */
  dirty: boolean;
  /** A selection waiting for the author to confirm discarding the changes. */
  pendingTarget: BibleTarget | undefined;
  /** Category the list is restricted to (Navigator counters); null shows every category. */
  categoryFilter: EntryCategory | null;

  load: () => Promise<void>;
  /** Shows an entry; with unsaved changes it asks first (pendingTarget). */
  select: (target: BibleTarget) => void;
  confirmPending: () => void;
  cancelPending: () => void;
  setDirty: (dirty: boolean) => void;
  setCategoryFilter: (category: EntryCategory | null) => void;
  /** Saves (creates when id is empty). Resolves the entry, or an error message. */
  save: (input: SaveEntryInput) => Promise<{ entry: BibleEntry } | { error: string }>;
  /** Deletes an entry (the backend removes its tags on scenes). Resolves null, or an error message. */
  remove: (id: string) => Promise<string | null>;
  clearError: () => void;
  reset: () => void;
}

/** Bumped on reset: answers from the previous project are dropped. */
let epoch = 0;

/** The binding types details as any: only a JSON object is accepted, anything else is read as {}. */
function normalize(entry: BibleEntry): BibleEntry {
  const d = entry.details;
  const isObj = typeof d === "object" && d !== null && !Array.isArray(d);
  return { ...entry, details: isObj ? d : {} };
}

function sortEntries(list: BibleEntry[]): BibleEntry[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name, "it", { sensitivity: "base" }));
}

export const useBibleStore = create<BibleState>()((set, get) => ({
  entries: [],
  status: "idle",
  error: null,
  target: null,
  dirty: false,
  pendingTarget: undefined,
  categoryFilter: null,

  load: async () => {
    const e = epoch;
    set({ status: "loading", error: null });
    try {
      const list = await ProjectService.ListBible("");
      if (e !== epoch) return;
      set({ entries: sortEntries((list ?? []).map(normalize)), status: "ready" });
    } catch (err) {
      if (e === epoch) set({ status: "error", error: userMessage(err) });
    }
  },

  select: (target) => {
    if (get().dirty) {
      set({ pendingTarget: target });
      return;
    }
    set({ target, pendingTarget: undefined });
  },

  confirmPending: () => {
    const { pendingTarget } = get();
    if (pendingTarget === undefined) return;
    set({ target: pendingTarget, pendingTarget: undefined, dirty: false });
  },

  cancelPending: () => set({ pendingTarget: undefined }),

  setDirty: (dirty) => set({ dirty }),

  setCategoryFilter: (categoryFilter) => set({ categoryFilter }),

  save: async (input) => {
    const e = epoch;
    try {
      const saved = normalize(
        await ProjectService.SaveBibleEntry({
          id: input.id,
          category: input.category,
          name: input.name.trim(),
          summary: input.summary,
          details: input.details,
        }),
      );
      if (e !== epoch) return { error: "Il progetto è cambiato: il salvataggio è stato ignorato." };
      set((s) => ({
        entries: sortEntries([...s.entries.filter((x) => x.id !== saved.id), saved]),
        dirty: false,
        target: { id: saved.id },
      }));
      return { entry: saved };
    } catch (err) {
      return { error: userMessage(err) };
    }
  },

  remove: async (id) => {
    const e = epoch;
    try {
      await ProjectService.DeleteBibleEntry(id);
    } catch (err) {
      if (e !== epoch) return userMessage(err);
      // The list may be stale (not_found): refresh it quietly, the message goes to the caller.
      void ProjectService.ListBible("")
        .then((list) => {
          if (e === epoch) set({ entries: sortEntries((list ?? []).map(normalize)) });
        })
        .catch(() => undefined);
      return userMessage(err);
    }
    if (e !== epoch) return null;
    set((s) => ({
      entries: s.entries.filter((x) => x.id !== id),
      target: s.target && "id" in s.target && s.target.id === id ? null : s.target,
      dirty: s.target && "id" in s.target && s.target.id === id ? false : s.dirty,
    }));
    useSceneStore.getState().dropBibleId(id);
    return null;
  },

  clearError: () => set({ error: null }),

  reset: () => {
    epoch++;
    set({
      entries: [],
      status: "idle",
      error: null,
      target: null,
      dirty: false,
      pendingTarget: undefined,
      categoryFilter: null,
    });
  },
}));
