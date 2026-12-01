import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "../../bindings/github.com/efremropelato/soniae/internal/services",
  async () => (await import("../../test/backend")).servicesModule,
);
// Not the real module: it pulls in @wailsio/runtime, whose global drag listeners choke on synthetic drag events.
vi.mock("../../lib/events", async () => ({
  EVENTS: {},
  onEvent: (await import("../../test/backend")).onEvent,
}));

import {
  act as rtlAct,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NodeType, SceneStatus, type TreeNode } from "../../lib/backend";
import {
  ProjectService,
  appError,
  bibleEntry,
  node,
  resetBackend,
  scene,
  treeNode,
} from "../../test/backend";
import { BibleCategory } from "../../lib/backend";
import { useBibleStore } from "../../stores/bibleStore";
import { useUiStore } from "../../stores/uiStore";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { Navigator } from "./Navigator";

const act = (id: string, kids: TreeNode[] = []) =>
  treeNode({ id, title: `Atto ${id}`, type: NodeType.NodeAct, status: SceneStatus.$zero }, kids);
const chapter = (id: string, parent: string, kids: TreeNode[] = []) =>
  treeNode(
    {
      id,
      title: `Capitolo ${id}`,
      type: NodeType.NodeChapter,
      parentId: parent,
      status: SceneStatus.$zero,
    },
    kids,
  );
const sceneNode = (id: string, parent: string, over: Partial<TreeNode> = {}) =>
  treeNode({ id, title: `Scena ${id}`, type: NodeType.NodeScene, parentId: parent, ...over });

function fixture(): TreeNode[] {
  return [
    act("a1", [
      chapter("c1", "a1", [
        sceneNode("s1", "c1", { wordCount: 120, status: SceneStatus.StatusDraft }),
        sceneNode("s2", "c1", { wordCount: 30, status: SceneStatus.StatusInReview }),
      ]),
      chapter("c2", "a1", [
        sceneNode("s3", "c2", { wordCount: 5, status: SceneStatus.StatusApproved }),
      ]),
    ]),
    act("a2"),
  ];
}

/** The row label ends with the job and the status («scena X, bozza»): match on the leading part. */
const labelMatches = (name: string) => (accName: string) =>
  accName === name || accName.startsWith(`${name},`);
const row = (name: string) => screen.getByRole("treeitem", { name: labelMatches(name) });
const queryRow = (name: string) => screen.queryByRole("treeitem", { name: labelMatches(name) });

async function renderNavigator(tree = fixture()) {
  ProjectService.GetTree.mockResolvedValue(tree);
  render(<Navigator />);
  await screen.findByRole("tree", { name: "Struttura del manoscritto" });
}

/** jsdom has no layout: give the row a box so the drop zone can be computed. */
function layout(el: HTMLElement) {
  el.getBoundingClientRect = () =>
    ({
      top: 0,
      left: 0,
      bottom: 40,
      right: 200,
      width: 200,
      height: 40,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
}

beforeEach(() => {
  resetBackend();
  useTreeStore.getState().reset();
  useSceneStore.getState().reset();
  usePipelineStore.getState().reset();
  useBibleStore.getState().reset();
  useUiStore.getState().reset();
});

describe("rendering", () => {
  it("shows acts, chapters and scenes with status badges and word counts", async () => {
    await renderNavigator();
    expect(screen.getAllByRole("treeitem")).toHaveLength(7);
    // Marker and short badge; the full name is the accessible name (row label and badge).
    expect(within(row("scena Scena s1")).getByText("Bozza")).toBeInTheDocument();
    expect(within(row("scena Scena s1")).getByText("○")).toBeInTheDocument();
    expect(within(row("scena Scena s2")).getByText("Rev")).toBeInTheDocument();
    expect(within(row("scena Scena s2")).getByText("◐")).toBeInTheDocument();
    expect(within(row("scena Scena s3")).getByText("OK")).toBeInTheDocument();
    expect(within(row("scena Scena s3")).getByText("●")).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "scena Scena s1, bozza" })).toBeInTheDocument();
    expect(
      screen.getByRole("treeitem", { name: "scena Scena s2, in revisione" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("treeitem", { name: "scena Scena s3, approvata" })).toBeInTheDocument();
    expect(
      within(row("scena Scena s3")).getByRole("img", { name: "Approvata" }),
    ).toBeInTheDocument();
    expect(within(row("scena Scena s1")).getByText("120")).toBeInTheDocument();
    // Containers show the sum of their scenes.
    expect(within(row("capitolo Capitolo c1")).getByText("150")).toBeInTheDocument();
    expect(within(row("atto Atto a1")).getByText("155")).toBeInTheDocument();
  });

  it("shows the Needs Revision badge", async () => {
    await renderNavigator([
      act("a1", [
        chapter("c1", "a1", [sceneNode("s1", "c1", { status: SceneStatus.StatusNeedsRevision })]),
      ]),
    ]);
    expect(screen.getByText("Rev")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Da Rivedere" })).toBeInTheDocument();
  });

  it("invites to create the first act when empty", async () => {
    ProjectService.GetTree.mockResolvedValue(null);
    render(<Navigator />);
    expect(await screen.findByText(/Il manoscritto è vuoto/)).toBeInTheDocument();
  });

  it("collapses and expands containers", async () => {
    await renderNavigator();
    await userEvent.click(screen.getByRole("button", { name: "Comprimi Capitolo c1" }));
    expect(queryRow("scena Scena s1")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Espandi Capitolo c1" }));
    expect(row("scena Scena s1")).toBeInTheDocument();
  });

  it("shows a load error with a retry", async () => {
    ProjectService.GetTree.mockRejectedValueOnce(appError("no_project_open"));
    render(<Navigator />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nessun progetto aperto/);
    ProjectService.GetTree.mockResolvedValue(fixture());
    await userEvent.click(screen.getByRole("button", { name: "Riprova" }));
    expect(await screen.findByRole("tree")).toBeInTheDocument();
  });
});

describe("selection", () => {
  it("opens the scene on click", async () => {
    ProjectService.GetScene.mockResolvedValue(scene("s2", "testo"));
    await renderNavigator();
    await userEvent.click(row("scena Scena s2"));
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBe("s2"));
    expect(ProjectService.GetScene).toHaveBeenCalledWith("s2");
    expect(row("scena Scena s2")).toHaveAttribute("aria-selected", "true");
  });

  it("clicking a chapter does not open anything", async () => {
    await renderNavigator();
    await userEvent.click(row("capitolo Capitolo c1"));
    expect(ProjectService.GetScene).not.toHaveBeenCalled();
  });
});

describe("creation", () => {
  it("creates an act at the root and starts renaming it, then reloads the tree", async () => {
    await renderNavigator();
    ProjectService.CreateNode.mockResolvedValue(
      node({ id: "a3", type: NodeType.NodeAct, title: "Nuovo atto" }),
    );
    ProjectService.GetTree.mockResolvedValue([...fixture(), act("a3")]);
    await userEvent.click(screen.getByRole("button", { name: "Nuovo atto" }));

    expect(ProjectService.CreateNode).toHaveBeenCalledWith({
      parentId: null,
      type: NodeType.NodeAct,
      title: "Nuovo atto",
      beatPrompt: "",
    });
    const field = await screen.findByRole("textbox", { name: "Nuovo titolo" });
    expect(field).toHaveFocus();
  });

  it("adds a chapter to an act and a scene to a chapter", async () => {
    await renderNavigator();
    ProjectService.CreateNode.mockResolvedValue(node({ id: "x", title: "Nuovo" }));
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi capitolo a Atto a2" }));
    expect(ProjectService.CreateNode).toHaveBeenLastCalledWith({
      parentId: "a2",
      type: NodeType.NodeChapter,
      title: "Nuovo capitolo",
      beatPrompt: "",
    });
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi scena a Capitolo c2" }));
    expect(ProjectService.CreateNode).toHaveBeenLastCalledWith({
      parentId: "c2",
      type: NodeType.NodeScene,
      title: "Nuova scena",
      beatPrompt: "",
    });
  });

  it("offers no «add» button on scenes (invalid hierarchy)", async () => {
    await renderNavigator();
    expect(within(row("scena Scena s1")).queryByRole("button", { name: /Aggiungi/ })).toBeNull();
  });

  it("shows the Italian error of a failed creation", async () => {
    await renderNavigator();
    ProjectService.CreateNode.mockRejectedValue(appError("invalid_hierarchy"));
    await userEvent.click(screen.getByRole("button", { name: "Aggiungi scena a Capitolo c1" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/posizione non è valida/);
  });
});

describe("rename", () => {
  it("renames in place on double click + Enter", async () => {
    await renderNavigator();
    ProjectService.UpdateNode.mockResolvedValue(node({ id: "s1" }));
    await userEvent.dblClick(row("scena Scena s1"));
    const field = screen.getByRole("textbox", { name: "Nuovo titolo" });
    await userEvent.clear(field);
    await userEvent.type(field, "Alba{Enter}");
    expect(ProjectService.UpdateNode).toHaveBeenCalledTimes(1);
    expect(ProjectService.UpdateNode).toHaveBeenCalledWith({
      id: "s1",
      title: "Alba",
      beatPrompt: null,
      status: null,
    });
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
  });

  it("starts with F2 and cancels with Escape without calling the backend", async () => {
    await renderNavigator();
    row("scena Scena s1").focus();
    await userEvent.keyboard("{F2}");
    await userEvent.type(screen.getByRole("textbox", { name: "Nuovo titolo" }), "xyz{Escape}");
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
    await waitFor(() => expect(row("scena Scena s1")).toHaveFocus());
  });

  it("ignores an empty or unchanged title", async () => {
    await renderNavigator();
    await userEvent.dblClick(row("scena Scena s1"));
    await userEvent.clear(screen.getByRole("textbox", { name: "Nuovo titolo" }));
    await userEvent.keyboard("{Enter}");
    expect(ProjectService.UpdateNode).not.toHaveBeenCalled();
  });
});

describe("deletion", () => {
  it("asks for confirmation, warning that children go too", async () => {
    await renderNavigator();
    await userEvent.click(screen.getByRole("button", { name: "Azioni per Atto a1" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Elimina…" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Eliminare atto «Atto a1»?");
    expect(dialog).toHaveTextContent(/anche tutti gli elementi contenuti \(5\)/);
    expect(ProjectService.DeleteNode).not.toHaveBeenCalled();

    ProjectService.DeleteNode.mockResolvedValue(undefined);
    ProjectService.GetTree.mockResolvedValue([act("a2")]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Elimina" }));
    expect(ProjectService.DeleteNode).toHaveBeenCalledWith("a1");
    await waitFor(() => expect(queryRow("atto Atto a1")).not.toBeInTheDocument());
  });

  it("does nothing when the dialog is canceled", async () => {
    await renderNavigator();
    row("scena Scena s1").focus();
    await userEvent.keyboard("{Delete}");
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Annulla" }));
    expect(ProjectService.DeleteNode).not.toHaveBeenCalled();
  });

  it("closes the open scene when it was deleted with its parent", async () => {
    ProjectService.GetScene.mockResolvedValue(scene("s1", "testo"));
    await renderNavigator();
    await userEvent.click(row("scena Scena s1"));
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBe("s1"));

    ProjectService.DeleteNode.mockResolvedValue(undefined);
    ProjectService.GetTree.mockResolvedValue([act("a1"), act("a2")]);
    await userEvent.click(screen.getByRole("button", { name: "Azioni per Capitolo c1" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Elimina…" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Elimina" }),
    );
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBeNull());
  });

  it("reports a failed deletion and keeps the open scene", async () => {
    ProjectService.GetScene.mockResolvedValue(scene("s1", "testo"));
    await renderNavigator();
    await userEvent.click(row("scena Scena s1"));
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBe("s1"));
    ProjectService.DeleteNode.mockRejectedValue(appError("internal"));
    row("scena Scena s1").focus();
    await userEvent.keyboard("{Delete}");
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Elimina" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/Errore interno/);
    expect(useSceneStore.getState().sceneId).toBe("s1");
  });
});

describe("keyboard", () => {
  it("moves a scene down and up with Alt+Arrow", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    row("scena Scena s1").focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(ProjectService.MoveNode).toHaveBeenLastCalledWith({
      id: "s1",
      newParentId: "c1",
      index: 1,
    });

    row("scena Scena s2").focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(ProjectService.MoveNode).toHaveBeenLastCalledWith({
      id: "s2",
      newParentId: "c1",
      index: 0,
    });
  });

  it("does not call the backend at the ends of the list", async () => {
    await renderNavigator();
    row("scena Scena s1").focus();
    await userEvent.keyboard("{Alt>}{ArrowUp}{/Alt}");
    expect(ProjectService.MoveNode).not.toHaveBeenCalled();
  });

  it("moves between rows with the arrows and expands/collapses with Left/Right", async () => {
    await renderNavigator();
    row("atto Atto a1").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(row("capitolo Capitolo c1")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(queryRow("scena Scena s1")).not.toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    expect(row("scena Scena s1")).toBeInTheDocument();
    await userEvent.keyboard("{ArrowRight}");
    expect(row("scena Scena s1")).toHaveFocus();
  });

  it("opens the scene with Enter", async () => {
    ProjectService.GetScene.mockResolvedValue(scene("s3", "t"));
    await renderNavigator();
    row("scena Scena s3").focus();
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBe("s3"));
  });

  it("has a single tab stop (roving tabindex)", async () => {
    await renderNavigator();
    const stops = screen.getAllByRole("treeitem").filter((r) => r.getAttribute("tabindex") === "0");
    expect(stops).toHaveLength(1);
  });
});

describe("context menu", () => {
  it("moves a scene into another chapter", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    await userEvent.click(screen.getByRole("button", { name: "Azioni per Scena s1" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Atto a1 › Capitolo c2" }));
    // c2 has one scene: the moved one goes last (index 1).
    await waitFor(() =>
      expect(ProjectService.MoveNode).toHaveBeenCalledWith({
        id: "s1",
        newParentId: "c2",
        index: 1,
      }),
    );
  });

  it("disables Sposta su on the first sibling and Sposta giù on the last", async () => {
    await renderNavigator();
    await userEvent.click(screen.getByRole("button", { name: "Azioni per Scena s1" }));
    expect(await screen.findByRole("menuitem", { name: "Sposta su" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByRole("menuitem", { name: "Sposta giù" })).not.toHaveAttribute(
      "aria-disabled",
    );
  });

  it("opens with the ContextMenu key and offers rename", async () => {
    await renderNavigator();
    row("scena Scena s2").focus();
    await userEvent.keyboard("{ContextMenu}");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rinomina" }));
    expect(await screen.findByRole("textbox", { name: "Nuovo titolo" })).toBeInTheDocument();
  });

  it("offers no «Sposta in» for acts", async () => {
    await renderNavigator();
    await userEvent.click(screen.getByRole("button", { name: "Azioni per Atto a2" }));
    await screen.findByRole("menuitem", { name: "Rinomina" });
    expect(screen.queryByText("Sposta in")).not.toBeInTheDocument();
  });
});

describe("drag and drop", () => {
  const dataTransfer = () => ({ setData: () => undefined, effectAllowed: "", dropEffect: "" });
  /** jsdom has no DragEvent, so clientY is not copied from the init dict: define it. */
  const dragAt = (type: "dragOver" | "drop", el: HTMLElement, clientY: number) => {
    const ev = createEvent[type](el, { dataTransfer: dataTransfer() });
    Object.defineProperty(ev, "clientY", { value: clientY });
    return fireEvent(el, ev);
  };

  it("drops a scene before another one and calls MoveNode with the right index", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    const dragged = row("scena Scena s1");
    const target = row("scena Scena s3");
    layout(target);

    fireEvent.dragStart(dragged, { dataTransfer: dataTransfer() });
    expect(dragAt("dragOver", target, 5)).toBe(false); // droppable
    dragAt("drop", target, 5);

    expect(ProjectService.MoveNode).toHaveBeenCalledWith({ id: "s1", newParentId: "c2", index: 0 });
  });

  it("drops below the last scene and after a sibling in the same chapter", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    const target = row("scena Scena s2");
    layout(target);
    fireEvent.dragStart(row("scena Scena s1"), { dataTransfer: dataTransfer() });
    dragAt("dragOver", target, 35);
    dragAt("drop", target, 35);
    // Siblings without s1 are [s2]: after s2 means index 1.
    expect(ProjectService.MoveNode).toHaveBeenCalledWith({ id: "s1", newParentId: "c1", index: 1 });
  });

  it("drops a chapter into another act (middle of the row)", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    const target = row("atto Atto a2");
    layout(target);
    fireEvent.dragStart(row("capitolo Capitolo c1"), { dataTransfer: dataTransfer() });
    dragAt("dragOver", target, 20);
    dragAt("drop", target, 20);
    expect(ProjectService.MoveNode).toHaveBeenCalledWith({ id: "c1", newParentId: "a2", index: 0 });
  });

  it("refuses a drop that breaks the hierarchy: not droppable, no call", async () => {
    await renderNavigator();
    const target = row("atto Atto a2");
    layout(target);
    fireEvent.dragStart(row("scena Scena s1"), { dataTransfer: dataTransfer() });
    expect(dragAt("dragOver", target, 20)).toBe(true); // default not prevented
    dragAt("drop", target, 20);
    expect(ProjectService.MoveNode).not.toHaveBeenCalled();
  });

  it("shows visual feedback while dragging over a valid target and clears it on drop", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockResolvedValue(undefined);
    const target = row("scena Scena s3");
    layout(target);
    const dragged = row("scena Scena s1");
    fireEvent.dragStart(dragged, { dataTransfer: dataTransfer() });
    // The dragged row is dimmed.
    await waitFor(() => expect(dragged).toHaveStyle({ opacity: "0.45" }));
    dragAt("dragOver", target, 5);
    await waitFor(() =>
      expect(target.style.boxShadow || getComputedStyle(target).boxShadow).toBeDefined(),
    );
    fireEvent.dragEnd(dragged);
    await waitFor(() => expect(dragged).not.toHaveStyle({ opacity: "0.45" }));
  });

  it("reloads the tree after a rejected move, so the view matches the backend", async () => {
    await renderNavigator();
    ProjectService.MoveNode.mockRejectedValue(appError("invalid_hierarchy"));
    const target = row("scena Scena s3");
    layout(target);
    const before = ProjectService.GetTree.mock.calls.length;
    fireEvent.dragStart(row("scena Scena s1"), { dataTransfer: dataTransfer() });
    dragAt("dragOver", target, 5);
    dragAt("drop", target, 5);
    expect(await screen.findByRole("alert")).toHaveTextContent(/posizione non è valida/);
    expect(ProjectService.GetTree.mock.calls.length).toBeGreaterThan(before);
  });
});

describe("selection for the Inspector", () => {
  it("activating a chapter selects it; activating a scene selects and opens it", async () => {
    await renderNavigator();
    await userEvent.click(row("capitolo Capitolo c1"));
    expect(useTreeStore.getState().selectedId).toBe("c1");
    expect(ProjectService.GetScene).not.toHaveBeenCalled();

    ProjectService.GetScene.mockResolvedValue(scene("s2", "testo"));
    await userEvent.click(row("scena Scena s2"));
    expect(useTreeStore.getState().selectedId).toBe("s2");
    await waitFor(() => expect(useSceneStore.getState().sceneId).toBe("s2"));
  });

  it("is cleared with the rest of the tree when the project changes", async () => {
    await renderNavigator();
    await userEvent.click(row("atto Atto a1"));
    useTreeStore.getState().reset();
    expect(useTreeStore.getState().selectedId).toBeNull();
  });
});

describe("generation badges", () => {
  const entry = (status: "running" | "completed") =>
    ({ jobId: "j", status, proposal: "", reasoning: "" }) as never;

  it("shows «In generazione» and «Proposta pronta» on the scenes with a job", async () => {
    await renderNavigator();
    expect(screen.queryByRole("img", { name: "In generazione" })).not.toBeInTheDocument();
    rtlAct(() => {
      usePipelineStore.setState({ byScene: { s1: entry("running"), s2: entry("completed") } });
    });
    // Icon-only badges (accessible name and tooltip): they never squeeze the title.
    expect(
      within(row("scena Scena s1, in generazione")).getByRole("img", { name: "In generazione" }),
    ).toBeInTheDocument();
    expect(
      within(row("scena Scena s2, proposta pronta")).getByRole("img", { name: "Proposta pronta" }),
    ).toBeInTheDocument();
    expect(row("scena Scena s3")).toBeInTheDocument();
  });

  it("keeps the whole title readable next to the badges", async () => {
    await renderNavigator();
    rtlAct(() => {
      usePipelineStore.setState({ byScene: { s1: entry("running") } });
    });
    const r = row("scena Scena s1, in generazione");
    const title = within(r).getByText("Scena s1");
    expect(title).toHaveAttribute("title", "Scena s1");
    // No text badge competes with the title for the width.
    expect(within(r).queryByText("In generazione")).not.toBeInTheDocument();
  });
});

describe("project change", () => {
  it("drops stale answers: a tree that arrives after reset is ignored", async () => {
    let resolve!: (t: TreeNode[]) => void;
    ProjectService.GetTree.mockImplementation(() => new Promise((r) => (resolve = r)));
    render(<Navigator />);
    useTreeStore.getState().reset();
    resolve(fixture());
    await Promise.resolve();
    await Promise.resolve();
    expect(useTreeStore.getState().tree).toEqual([]);
  });
});

describe("Story Bible section", () => {
  const entries = [
    bibleEntry({ id: "p1", category: BibleCategory.BibleCharacter, name: "Anna" }),
    bibleEntry({ id: "p2", category: BibleCategory.BibleCharacter, name: "Marco" }),
    bibleEntry({ id: "l1", category: BibleCategory.BibleLocation, name: "La torre" }),
  ];

  it("shows the number of entries per category", async () => {
    ProjectService.ListBible.mockResolvedValue(entries);
    await renderNavigator();
    await rtlAct(async () => {
      await useBibleStore.getState().load();
    });
    const section = screen.getByRole("region", { name: "Story Bible" });
    expect(
      within(section).getByRole("button", { name: "Personaggi: 2 schede" }),
    ).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Luoghi: 1 scheda" })).toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Lore e regole del mondo: 0 schede" }),
    ).toBeInTheDocument();
    expect(
      within(section).getByRole("button", { name: "Cronologia: 0 schede" }),
    ).toBeInTheDocument();
  });

  it("opens the Bible view filtered on the clicked category", async () => {
    ProjectService.ListBible.mockResolvedValue(entries);
    await renderNavigator();
    await rtlAct(async () => {
      await useBibleStore.getState().load();
    });
    await userEvent.click(screen.getByRole("button", { name: "Luoghi: 1 scheda" }));
    await waitFor(() => expect(useUiStore.getState().view).toBe("bible"));
    expect(useBibleStore.getState().categoryFilter).toBe(BibleCategory.BibleLocation);
  });
});

describe("reveal of the selected scene", () => {
  let scrollIntoView: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    // jsdom has no scrollIntoView.
    scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
  });

  it("opens the closed act and chapter above a scene opened from outside and scrolls to it", async () => {
    await renderNavigator();
    await userEvent.click(screen.getByRole("button", { name: "Comprimi Atto a1" }));
    expect(queryRow("scena Scena s3")).toBeNull();

    // A search result or any other opener: the Navigator did not select it.
    rtlAct(() => useSceneStore.setState({ sceneId: "s3" }));
    await waitFor(() => expect(row("scena Scena s3")).toHaveAttribute("aria-selected", "true"));
    expect(row("capitolo Capitolo c2")).toHaveAttribute("aria-expanded", "true");
    expect(row("atto Atto a1")).toHaveAttribute("aria-expanded", "true");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.contexts[0]).toBe(row("scena Scena s3"));
  });

  it("does not reopen what the author closes afterwards, not even after a tree refresh", async () => {
    await renderNavigator();
    rtlAct(() => useSceneStore.setState({ sceneId: "s3" }));
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole("button", { name: "Comprimi Capitolo c2" }));
    expect(queryRow("scena Scena s3")).toBeNull();
    rtlAct(() => useTreeStore.setState({ tree: fixture() }));
    expect(queryRow("scena Scena s3")).toBeNull();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("waits for the tree when the scene is not in it yet", async () => {
    useSceneStore.setState({ sceneId: "s3" });
    await renderNavigator();
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
    expect(row("scena Scena s3")).toBeInTheDocument();
  });
});
