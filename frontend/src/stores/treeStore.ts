import { create } from "zustand";
import { NodeType, ProjectService, type Node, type TreeNode } from "../lib/backend";
import { userMessage } from "../lib/errors";
import { collectSceneIds, findNode } from "../features/navigator/treeOps";

type TreeStatus = "idle" | "loading" | "ready" | "error";

interface TreeState {
  tree: TreeNode[];
  /** Node last activated in the Navigator (the Inspector shows acts and chapters from it). */
  selectedId: string | null;
  status: TreeStatus;
  /** User-facing message of the last failed operation. */
  error: string | null;
  /** True while a mutation is in flight. */
  busy: boolean;
  selectNode: (id: string | null) => void;
  load: () => Promise<void>;
  /** Reloads the tree without touching the status: used after autosaves. */
  refresh: () => Promise<void>;
  createNode: (parentId: string | null, type: NodeType, title: string) => Promise<Node | null>;
  renameNode: (id: string, title: string) => Promise<boolean>;
  /** Deletes the node; returns the ids of the scenes that went with it, or null on failure. */
  deleteNode: (id: string) => Promise<string[] | null>;
  moveNode: (id: string, newParentId: string | null, index: number) => Promise<boolean>;
  clearError: () => void;
  reset: () => void;
}

/** Bumped on reset: answers that belong to an older project are dropped. */
let epoch = 0;
/** Numbers the tree requests: only the newest answer is applied, so a slow silent refresh never overwrites a fresher tree. */
let requestSeq = 0;

/** Normalizes the nullable slices of the bindings (children is never null in practice). */
function normalize(nodes: TreeNode[] | null): TreeNode[] {
  return (nodes ?? []).map((n) => ({ ...n, children: normalize(n.children) }));
}

export const useTreeStore = create<TreeState>()((set, get) => {
  /** Runs a mutation, reloads the tree and reports errors in Italian. */
  async function mutate<T>(op: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
    const e = epoch;
    set({ busy: true, error: null });
    try {
      const value = await op();
      if (e !== epoch) return { ok: false };
      return { ok: true, value };
    } catch (err) {
      if (e === epoch) set({ error: userMessage(err) });
      return { ok: false };
    } finally {
      if (e === epoch) set({ busy: false });
    }
  }

  async function fetchTree(e: number): Promise<TreeNode[] | null> {
    const seq = ++requestSeq;
    const tree = normalize(await ProjectService.GetTree());
    return e === epoch && seq === requestSeq ? tree : null;
  }

  async function reloadAfterMutation(): Promise<void> {
    const e = epoch;
    try {
      const tree = await fetchTree(e);
      if (tree) set({ tree, status: "ready" });
    } catch (err) {
      if (e === epoch) set({ error: userMessage(err) });
    }
  }

  return {
    tree: [],
    selectedId: null,
    status: "idle",
    error: null,
    busy: false,
    selectNode: (id) => set({ selectedId: id }),
    load: async () => {
      const e = epoch;
      set({ status: "loading", error: null });
      try {
        const tree = await fetchTree(e);
        if (tree) set({ tree, status: "ready" });
      } catch (err) {
        if (e === epoch) set({ status: "error", error: userMessage(err) });
      }
    },
    refresh: async () => {
      const e = epoch;
      try {
        const tree = await fetchTree(e);
        // A refresh that supersedes a pending load also completes it.
        if (tree) set((s) => ({ tree, status: s.status === "loading" ? "ready" : s.status }));
      } catch {
        // Silent: the next explicit load reports the problem.
      }
    },
    createNode: async (parentId, type, title) => {
      const r = await mutate(() =>
        ProjectService.CreateNode({ parentId, type, title, beatPrompt: "" }),
      );
      if (!r.ok) return null;
      await reloadAfterMutation();
      return r.value;
    },
    renameNode: async (id, title) => {
      const r = await mutate(() =>
        ProjectService.UpdateNode({ id, title, beatPrompt: null, status: null }),
      );
      if (r.ok) await reloadAfterMutation();
      return r.ok;
    },
    deleteNode: async (id) => {
      const node = findNode(get().tree, id);
      const sceneIds = node ? collectSceneIds(node) : [];
      const r = await mutate(() => ProjectService.DeleteNode(id));
      // Reload even on failure: the node may be gone already (not_found).
      await reloadAfterMutation();
      return r.ok ? sceneIds : null;
    },
    moveNode: async (id, newParentId, index) => {
      const r = await mutate(() => ProjectService.MoveNode({ id, newParentId, index }));
      // Reload on failure too, so the view matches the backend after a rejected move.
      await reloadAfterMutation();
      return r.ok;
    },
    clearError: () => set({ error: null }),
    reset: () => {
      epoch++;
      set({ tree: [], selectedId: null, status: "idle", error: null, busy: false });
    },
  };
});
