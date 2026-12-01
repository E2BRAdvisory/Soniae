/** Pure helpers on the manuscript tree: lookup, hierarchy rules and moves. */
import { NodeType, type TreeNode } from "../../lib/backend";

/** Children each node type may contain: acts at the root, chapters in acts, scenes in chapters. */
const CHILD_TYPE: Record<NodeType, NodeType | null> = {
  [NodeType.$zero]: null,
  [NodeType.NodeAct]: NodeType.NodeChapter,
  [NodeType.NodeChapter]: NodeType.NodeScene,
  [NodeType.NodeScene]: null,
};

/** The type a container of this type holds (null for scenes). */
export function childTypeOf(type: NodeType): NodeType | null {
  return CHILD_TYPE[type];
}

/** True when a node of childType may sit under a parent of parentType (null = root). */
export function canContain(parentType: NodeType | null, childType: NodeType): boolean {
  if (parentType === null) return childType === NodeType.NodeAct;
  return CHILD_TYPE[parentType] === childType;
}

export function findNode(tree: TreeNode[], id: string): TreeNode | null {
  for (const n of tree) {
    if (n.id === id) return n;
    const inner = findNode(n.children ?? [], id);
    if (inner) return inner;
  }
  return null;
}

/** Ids of the ancestors of a node, from the act down to its parent; null when the node is not in the tree. */
export function ancestorIds(tree: TreeNode[], id: string): string[] | null {
  for (const n of tree) {
    if (n.id === id) return [];
    const inner = ancestorIds(n.children ?? [], id);
    if (inner) return [n.id, ...inner];
  }
  return null;
}

/** Siblings of a node (the root list for acts) and its index among them. */
export function siblingsOf(
  tree: TreeNode[],
  node: TreeNode,
): { siblings: TreeNode[]; index: number } {
  const siblings = node.parentId === null ? tree : (findNode(tree, node.parentId)?.children ?? []);
  return { siblings, index: siblings.findIndex((s) => s.id === node.id) };
}

export function collectSceneIds(node: TreeNode): string[] {
  if (node.type === NodeType.NodeScene) return [node.id];
  return (node.children ?? []).flatMap(collectSceneIds);
}

/** Number of nodes below this one, at any depth. */
export function countDescendants(node: TreeNode): number {
  return (node.children ?? []).reduce((acc, c) => acc + 1 + countDescendants(c), 0);
}

export function isDescendant(node: TreeNode, id: string): boolean {
  return (node.children ?? []).some((c) => c.id === id || isDescendant(c, id));
}

/** Word count shown for a node: scenes use their own, containers the sum of their scenes. */
export function displayWordCount(node: TreeNode): number {
  if (node.type === NodeType.NodeScene) return node.wordCount;
  return (node.children ?? []).reduce((acc, c) => acc + displayWordCount(c), 0);
}

/** Words of the whole manuscript: the sum over the root nodes. */
export function totalWordCount(tree: TreeNode[]): number {
  return tree.reduce((acc, n) => acc + displayWordCount(n), 0);
}

/**
 * Position of a scene for the headings of the editor: the chapter counted across the
 * whole manuscript (acts do not restart it) and the scene inside its chapter, both
 * from 1. Null when the id is not a scene of the tree.
 */
export function sceneNumber(
  tree: TreeNode[],
  sceneId: string,
): { chapter: number; scene: number } | null {
  let chapter = 0;
  const walk = (nodes: TreeNode[]): { chapter: number; scene: number } | null => {
    for (const n of nodes) {
      if (n.type === NodeType.NodeChapter) {
        chapter++;
        const idx = (n.children ?? []).findIndex(
          (c) => c.type === NodeType.NodeScene && c.id === sceneId,
        );
        if (idx >= 0) return { chapter, scene: idx + 1 };
      } else if (n.type === NodeType.NodeAct) {
        const found = walk(n.children ?? []);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(tree);
}

export interface MoveTarget {
  newParentId: string | null;
  index: number;
}

export type DropZone = "before" | "after" | "inside";

/**
 * Resolves a drop of dragId on targetId into a MoveNode request, or null when
 * the drop is not allowed or would change nothing. `index` counts the new
 * siblings WITHOUT the dragged node (that is how MoveNode reads it). When the
 * requested before/after zone breaks the hierarchy (a scene dropped next to a
 * chapter) it falls back to dropping inside the target, if that is valid.
 */
export function resolveDrop(
  tree: TreeNode[],
  dragId: string,
  targetId: string,
  zone: DropZone,
): (MoveTarget & { zone: DropZone }) | null {
  const drag = findNode(tree, dragId);
  const target = findNode(tree, targetId);
  if (!drag || !target || drag.id === target.id) return null;
  if (isDescendant(drag, target.id)) return null;

  const tryInside = (): (MoveTarget & { zone: DropZone }) | null => {
    if (!canContain(target.type, drag.type)) return null;
    const kids = (target.children ?? []).filter((c) => c.id !== drag.id);
    return { newParentId: target.id, index: kids.length, zone: "inside" };
  };
  if (zone === "inside") return finish(tree, drag, tryInside());

  const parent = target.parentId === null ? null : findNode(tree, target.parentId);
  if (!canContain(parent ? parent.type : null, drag.type)) return finish(tree, drag, tryInside());
  const sibs = (parent ? (parent.children ?? []) : tree).filter((c) => c.id !== drag.id);
  const at = sibs.findIndex((c) => c.id === target.id);
  return finish(tree, drag, {
    newParentId: target.parentId,
    index: zone === "before" ? at : at + 1,
    zone,
  });
}

/** Drops a resolved move that would leave the node where it already is. */
function finish<T extends MoveTarget>(tree: TreeNode[], drag: TreeNode, move: T | null): T | null {
  if (!move) return null;
  const { index } = siblingsOf(tree, drag);
  if (move.newParentId === drag.parentId && move.index === index) return null;
  return move;
}

/** Move one position up or down among siblings, or null at the ends. */
export function moveWithinSiblings(
  tree: TreeNode[],
  id: string,
  direction: "up" | "down",
): MoveTarget | null {
  const node = findNode(tree, id);
  if (!node) return null;
  const { siblings, index } = siblingsOf(tree, node);
  const next = direction === "up" ? index - 1 : index + 1;
  if (index < 0 || next < 0 || next >= siblings.length) return null;
  return { newParentId: node.parentId, index: next };
}

export interface ReparentOption {
  parent: TreeNode;
  label: string;
}

/**
 * Containers a node can be moved into (other chapters for a scene, other
 * acts for a chapter), in tree order. Acts have none.
 */
export function reparentOptions(tree: TreeNode[], id: string): ReparentOption[] {
  const node = findNode(tree, id);
  if (!node || node.type === NodeType.NodeAct) return [];
  const out: ReparentOption[] = [];
  for (const act of tree) {
    if (node.type === NodeType.NodeChapter) {
      if (act.id !== node.parentId) out.push({ parent: act, label: act.title });
      continue;
    }
    for (const ch of act.children ?? []) {
      if (ch.id !== node.parentId) out.push({ parent: ch, label: `${act.title} › ${ch.title}` });
    }
  }
  return out;
}

/** Ids of the nodes shown in the tree, depth first, skipping collapsed branches. */
export function visibleNodes(
  tree: TreeNode[],
  collapsed: ReadonlySet<string>,
): { node: TreeNode; depth: number }[] {
  const out: { node: TreeNode; depth: number }[] = [];
  const walk = (nodes: TreeNode[], depth: number) => {
    for (const n of nodes) {
      out.push({ node: n, depth });
      if (!collapsed.has(n.id)) walk(n.children ?? [], depth + 1);
    }
  };
  walk(tree, 0);
  return out;
}
