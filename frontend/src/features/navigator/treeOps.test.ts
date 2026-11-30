import { describe, expect, it } from "vitest";
import { NodeType, type TreeNode } from "../../lib/backend";
import {
  canContain,
  collectSceneIds,
  countDescendants,
  displayWordCount,
  moveWithinSiblings,
  reparentOptions,
  resolveDrop,
  sceneNumber,
  totalWordCount,
  visibleNodes,
} from "./treeOps";

const n = (
  id: string,
  type: NodeType,
  parentId: string | null,
  children: TreeNode[] = [],
  wordCount = 0,
): TreeNode => ({
  id,
  type,
  parentId,
  children,
  wordCount,
  sortOrder: 0,
  title: id,
  beatPrompt: "",
  summary: "",
  status:
    type === NodeType.NodeScene ? ("draft" as TreeNode["status"]) : ("" as TreeNode["status"]),
  activeRevisionId: null,
});
const act = (id: string, ch: TreeNode[] = []) => n(id, NodeType.NodeAct, null, ch);
const chap = (id: string, parent: string, sc: TreeNode[] = []) =>
  n(id, NodeType.NodeChapter, parent, sc);
const sc = (id: string, parent: string, words = 0) => n(id, NodeType.NodeScene, parent, [], words);

const tree = [
  act("a1", [
    chap("c1", "a1", [sc("s1", "c1", 10), sc("s2", "c1", 20)]),
    chap("c2", "a1", [sc("s3", "c2", 5)]),
  ]),
  act("a2", [chap("c3", "a2")]),
];

describe("hierarchy", () => {
  it("allows acts at the root, chapters in acts, scenes in chapters", () => {
    expect(canContain(null, NodeType.NodeAct)).toBe(true);
    expect(canContain(null, NodeType.NodeScene)).toBe(false);
    expect(canContain(NodeType.NodeAct, NodeType.NodeChapter)).toBe(true);
    expect(canContain(NodeType.NodeAct, NodeType.NodeScene)).toBe(false);
    expect(canContain(NodeType.NodeChapter, NodeType.NodeScene)).toBe(true);
    expect(canContain(NodeType.NodeScene, NodeType.NodeScene)).toBe(false);
  });
});

describe("aggregates", () => {
  it("sums scene words for containers and counts descendants", () => {
    expect(displayWordCount(tree[0])).toBe(35);
    expect(displayWordCount(tree[0].children![0])).toBe(30);
    expect(displayWordCount(tree[0].children![0].children![0])).toBe(10);
    expect(countDescendants(tree[0])).toBe(5);
    expect(collectSceneIds(tree[0])).toEqual(["s1", "s2", "s3"]);
  });

  it("hides the children of collapsed nodes", () => {
    expect(visibleNodes(tree, new Set(["c1", "a2"])).map((r) => r.node.id)).toEqual([
      "a1",
      "c1",
      "c2",
      "s3",
      "a2",
    ]);
  });
});

describe("moveWithinSiblings", () => {
  it("moves one step among siblings and stops at the ends", () => {
    expect(moveWithinSiblings(tree, "s1", "down")).toEqual({ newParentId: "c1", index: 1 });
    expect(moveWithinSiblings(tree, "s2", "up")).toEqual({ newParentId: "c1", index: 0 });
    expect(moveWithinSiblings(tree, "s1", "up")).toBeNull();
    expect(moveWithinSiblings(tree, "s2", "down")).toBeNull();
    expect(moveWithinSiblings(tree, "a1", "down")).toEqual({ newParentId: null, index: 1 });
  });
});

describe("reparentOptions", () => {
  it("offers the other chapters for a scene and the other acts for a chapter", () => {
    expect(reparentOptions(tree, "s1").map((o) => o.parent.id)).toEqual(["c2", "c3"]);
    expect(reparentOptions(tree, "c1").map((o) => o.parent.id)).toEqual(["a2"]);
    expect(reparentOptions(tree, "a1")).toEqual([]);
  });
});

describe("resolveDrop", () => {
  it("counts the new siblings without the dragged node", () => {
    // s1 dropped after s2: siblings without s1 are [s2], so index 1.
    expect(resolveDrop(tree, "s1", "s2", "after")).toEqual({
      newParentId: "c1",
      index: 1,
      zone: "after",
    });
    // s2 dropped before s1: index 0.
    expect(resolveDrop(tree, "s2", "s1", "before")).toEqual({
      newParentId: "c1",
      index: 0,
      zone: "before",
    });
  });

  it("moves across chapters", () => {
    expect(resolveDrop(tree, "s1", "s3", "before")).toEqual({
      newParentId: "c2",
      index: 0,
      zone: "before",
    });
    expect(resolveDrop(tree, "s1", "s3", "after")).toEqual({
      newParentId: "c2",
      index: 1,
      zone: "after",
    });
  });

  it("drops inside a container at the end", () => {
    expect(resolveDrop(tree, "s1", "c2", "inside")).toEqual({
      newParentId: "c2",
      index: 1,
      zone: "inside",
    });
    expect(resolveDrop(tree, "c1", "a2", "inside")).toEqual({
      newParentId: "a2",
      index: 1,
      zone: "inside",
    });
  });

  it("falls back to inside when before/after would break the hierarchy", () => {
    expect(resolveDrop(tree, "s1", "c2", "before")).toEqual({
      newParentId: "c2",
      index: 1,
      zone: "inside",
    });
  });

  it("rejects invalid or pointless drops", () => {
    expect(resolveDrop(tree, "s1", "a2", "inside")).toBeNull(); // scene into act
    expect(resolveDrop(tree, "a1", "c1", "inside")).toBeNull(); // act into its chapter
    expect(resolveDrop(tree, "a1", "a1", "before")).toBeNull();
    expect(resolveDrop(tree, "s1", "s1", "after")).toBeNull();
    expect(resolveDrop(tree, "c1", "s3", "after")).toBeNull(); // chapter next to a scene
    expect(resolveDrop(tree, "s1", "s2", "before")).toBeNull(); // already there
    expect(resolveDrop(tree, "s2", "s1", "after")).toBeNull();
  });

  it("reorders acts at the root", () => {
    expect(resolveDrop(tree, "a1", "a2", "after")).toEqual({
      newParentId: null,
      index: 1,
      zone: "after",
    });
  });
});

describe("sceneNumber and totalWordCount", () => {
  it("counts chapters across acts and scenes inside their chapter, from 1", () => {
    const t = [
      act("a1", [
        chap("c1", "a1", [sc("s1", "c1"), sc("s2", "c1")]),
        chap("c2", "a1", [sc("s3", "c2")]),
      ]),
      act("a2", [chap("c3", "a2", [sc("s4", "c3"), sc("s5", "c3")])]),
    ];
    expect(sceneNumber(t, "s1")).toEqual({ chapter: 1, scene: 1 });
    expect(sceneNumber(t, "s2")).toEqual({ chapter: 1, scene: 2 });
    expect(sceneNumber(t, "s3")).toEqual({ chapter: 2, scene: 1 });
    // The second act does not restart the chapter count.
    expect(sceneNumber(t, "s5")).toEqual({ chapter: 3, scene: 2 });
  });

  it("is null for unknown ids and for containers", () => {
    expect(sceneNumber(tree, "nope")).toBeNull();
    expect(sceneNumber(tree, "c1")).toBeNull();
    expect(sceneNumber([], "s1")).toBeNull();
  });

  it("sums the words of the whole manuscript", () => {
    expect(totalWordCount(tree)).toBe(35);
    expect(totalWordCount([])).toBe(0);
  });
});
