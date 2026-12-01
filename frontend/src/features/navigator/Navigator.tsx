import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  Stack,
  Typography,
} from "@mui/material";
import { NodeType } from "../../lib/backend";
import { openBibleCategory } from "../../app/viewActions";
import { useBibleStore } from "../../stores/bibleStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { CATEGORIES, CATEGORY_LABEL } from "../bible/schema";
import { DEFAULT_TITLE, TYPE_LABEL } from "./labels";
import { NodeMenu } from "./NodeMenu";
import { NavigatorRow, type RowActions, type RowDnd } from "./NavigatorRow";
import {
  canContain,
  ancestorIds,
  childTypeOf,
  countDescendants,
  findNode,
  moveWithinSiblings,
  resolveDrop,
  visibleNodes,
  type DropZone,
} from "./treeOps";

interface MenuState {
  id: string;
  anchor: HTMLElement;
}

/** Zone of the row under the pointer: top/bottom edges reorder, the middle nests. */
function zoneFromPointer(el: HTMLElement, clientY: number, canNest: boolean): DropZone {
  const rect = el.getBoundingClientRect();
  if (rect.height <= 0) return canNest ? "inside" : "after";
  const ratio = (clientY - rect.top) / rect.height;
  if (!canNest) return ratio < 0.5 ? "before" : "after";
  if (ratio < 0.28) return "before";
  if (ratio > 0.72) return "after";
  return "inside";
}

/** STORY BIBLE section: entries per category; a click opens the Bible view filtered on it. */
function BibleSummary() {
  const entries = useBibleStore((s) => s.entries);
  const status = useBibleStore((s) => s.status);
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of entries) m.set(e.category, (m.get(e.category) ?? 0) + 1);
    return m;
  }, [entries]);
  return (
    <Box
      component="section"
      aria-labelledby="navigator-bible"
      sx={{ borderTop: 1, borderColor: "divider" }}
    >
      <Typography
        id="navigator-bible"
        variant="overline"
        component="h2"
        color="text.secondary"
        sx={{ display: "block", px: 1.5, pt: 1, lineHeight: 1.6 }}
      >
        Story Bible
      </Typography>
      <Box component="ul" sx={{ listStyle: "none", m: 0, px: 0.5, pb: 1 }}>
        {CATEGORIES.map((category) => {
          const n = counts.get(category) ?? 0;
          return (
            <Box component="li" key={category}>
              <Button
                fullWidth
                size="small"
                color="inherit"
                aria-label={
                  status === "ready"
                    ? `${CATEGORY_LABEL[category]}: ${n === 1 ? "1 scheda" : `${n} schede`}`
                    : CATEGORY_LABEL[category]
                }
                onClick={() => void openBibleCategory(category)}
                sx={{ justifyContent: "space-between", textTransform: "none", fontWeight: 400 }}
              >
                <span>{CATEGORY_LABEL[category]}</span>
                <Typography component="span" variant="caption" color="text.secondary">
                  {status === "ready" ? n : "–"}
                </Typography>
              </Button>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

/** Left panel: acts → chapters → scenes, with in-place editing, moves and deletion. */
export function Navigator() {
  const tree = useTreeStore((s) => s.tree);
  const status = useTreeStore((s) => s.status);
  const error = useTreeStore((s) => s.error);
  const busy = useTreeStore((s) => s.busy);
  const load = useTreeStore((s) => s.load);
  const createNode = useTreeStore((s) => s.createNode);
  const renameNode = useTreeStore((s) => s.renameNode);
  const deleteNode = useTreeStore((s) => s.deleteNode);
  const moveNode = useTreeStore((s) => s.moveNode);
  const clearError = useTreeStore((s) => s.clearError);
  const currentSceneId = useSceneStore((s) => s.sceneId);

  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hint, setHint] = useState<{ id: string; zone: DropZone } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<string | null>(null);
  /** Node that must get the keyboard focus again once the tree re-renders. */
  const pendingFocus = useRef<string | null>(null);
  /** Action chosen in the context menu, run once the menu is closed. */
  const afterMenu = useRef<(() => void) | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = useMemo(() => visibleNodes(tree, collapsed), [tree, collapsed]);

  // The tab stop follows the focused row; fall back to the selected scene or the first row.
  const tabStopId = useMemo(() => {
    const ids = new Set(rows.map((r) => r.node.id));
    if (focusId && ids.has(focusId)) return focusId;
    if (currentSceneId && ids.has(currentSceneId)) return currentSceneId;
    return rows[0]?.node.id ?? null;
  }, [rows, focusId, currentSceneId]);

  const focusRow = useCallback((id: string) => {
    const el = containerRef.current?.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(id)}"]`,
    );
    el?.focus();
  }, []);

  // A scene opened from outside the tree (search result, link, project reload) must be seen:
  // open the acts and chapters above it once, then bring its row into view. Adjusted while
  // rendering (no extra pass); `revealedFor` keeps a chapter the author closes afterwards closed,
  // and a refresh of the tree from re-opening it.
  if (currentSceneId !== revealedFor) {
    const ancestors = currentSceneId ? ancestorIds(tree, currentSceneId) : [];
    if (!currentSceneId) setRevealedFor(null);
    // A null answer: the tree has not loaded this scene yet, try again with the next tree.
    else if (ancestors) {
      setRevealedFor(currentSceneId);
      if (ancestors.some((id) => collapsed.has(id))) {
        setCollapsed(new Set([...collapsed].filter((id) => !ancestors.includes(id))));
      }
    }
  }

  // After the render that shows the row.
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!revealedFor) {
      scrolledFor.current = null;
      return;
    }
    if (scrolledFor.current === revealedFor) return;
    const el = containerRef.current?.querySelector<HTMLElement>(
      `[data-node-id="${CSS.escape(revealedFor)}"]`,
    );
    if (!el) return;
    scrolledFor.current = revealedFor;
    el.scrollIntoView?.({ block: "nearest" });
  }, [revealedFor, rows]);

  // Moving or renaming re-orders the DOM: give the focus back to the same node.
  useEffect(() => {
    const id = pendingFocus.current;
    if (id && !renamingId) {
      pendingFocus.current = null;
      focusRow(id);
    }
  }, [tree, renamingId, focusRow]);

  const expand = useCallback((id: string) => {
    setCollapsed((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const toggle = useCallback((id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const create = useCallback(
    async (parentId: string | null, type: NodeType) => {
      if (parentId) expand(parentId);
      const node = await createNode(parentId, type, DEFAULT_TITLE[type]);
      if (node) {
        setFocusId(node.id);
        setRenamingId(node.id);
        pendingFocus.current = node.id;
      }
    },
    [createNode, expand],
  );

  const doMove = useCallback(
    async (id: string, newParentId: string | null, index: number) => {
      if (newParentId) expand(newParentId);
      pendingFocus.current = id;
      await moveNode(id, newParentId, index);
    },
    [moveNode, expand],
  );

  const moveStep = useCallback(
    (id: string, direction: "up" | "down") => {
      const target = moveWithinSiblings(useTreeStore.getState().tree, id, direction);
      if (target) void doMove(id, target.newParentId, target.index);
    },
    [doMove],
  );

  const confirmDelete = async () => {
    const id = deleteId;
    setDeleteId(null);
    if (!id) return;
    const removedScenes = await deleteNode(id);
    if (removedScenes && currentSceneId && removedScenes.includes(currentSceneId)) {
      useSceneStore.getState().reset();
    }
  };

  const actions: RowActions = useMemo(
    () => ({
      onActivate: (id) => {
        setFocusId(id);
        const node = findNode(useTreeStore.getState().tree, id);
        if (!node) return;
        useTreeStore.getState().selectNode(id);
        if (node.type === NodeType.NodeScene) void useSceneStore.getState().openScene(id);
      },
      onFocusRow: (id) => setFocusId(id),
      onToggle: toggle,
      onStartRename: (id) => setRenamingId(id),
      onCommitRename: (id, title) => {
        setRenamingId(null);
        pendingFocus.current = id;
        const trimmed = title.trim();
        const node = findNode(useTreeStore.getState().tree, id);
        if (trimmed && node && trimmed !== node.title) void renameNode(id, trimmed);
        else focusRow(id);
      },
      onCancelRename: () => {
        const id = renamingId;
        setRenamingId(null);
        if (id) pendingFocus.current = id;
      },
      onAddChild: (id) => {
        const node = findNode(useTreeStore.getState().tree, id);
        const type = node ? childTypeOf(node.type) : null;
        if (type) void create(id, type);
      },
      onOpenMenu: (id, anchor) => setMenu({ id, anchor }),
    }),
    [toggle, renameNode, focusRow, create, renamingId],
  );

  const dnd: RowDnd = useMemo(
    () => ({
      onDragStart: (e: DragEvent<HTMLElement>, id: string) => {
        dragRef.current = id;
        setDraggingId(id);
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", id);
        }
      },
      onDragOver: (e, id) => {
        const dragId = dragRef.current;
        if (!dragId) return;
        const t = useTreeStore.getState().tree;
        const drag = findNode(t, dragId);
        const target = findNode(t, id);
        if (!drag || !target) return;
        const zone = zoneFromPointer(
          e.currentTarget,
          e.clientY,
          canContain(target.type, drag.type),
        );
        const res = resolveDrop(t, dragId, id, zone);
        if (!res) {
          setHint((h) => (h ? null : h));
          return;
        }
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        setHint((h) => (h && h.id === id && h.zone === res.zone ? h : { id, zone: res.zone }));
      },
      onDragLeave: (e, id) => {
        if (e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) return;
        setHint((h) => (h && h.id === id ? null : h));
      },
      onDrop: (e, id) => {
        const dragId = dragRef.current;
        dragRef.current = null;
        setDraggingId(null);
        setHint(null);
        if (!dragId) return;
        e.preventDefault();
        const t = useTreeStore.getState().tree;
        const drag = findNode(t, dragId);
        const target = findNode(t, id);
        if (!drag || !target) return;
        const zone = zoneFromPointer(
          e.currentTarget,
          e.clientY,
          canContain(target.type, drag.type),
        );
        const res = resolveDrop(t, dragId, id, zone);
        if (res) void doMove(dragId, res.newParentId, res.index);
      },
      onDragEnd: () => {
        dragRef.current = null;
        setDraggingId(null);
        setHint(null);
      },
    }),
    [doMove],
  );

  const onTreeKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const rowEl = (e.target as HTMLElement).closest<HTMLElement>("[data-node-id]");
    if (!rowEl || e.target !== rowEl) return;
    const id = rowEl.dataset.nodeId as string;
    const node = findNode(tree, id);
    if (!node) return;
    const idx = rows.findIndex((r) => r.node.id === id);

    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      moveStep(id, e.key === "ArrowUp" ? "up" : "down");
      return;
    }
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (rows[idx + 1]) focusRow(rows[idx + 1].node.id);
        break;
      case "ArrowUp":
        e.preventDefault();
        if (rows[idx - 1]) focusRow(rows[idx - 1].node.id);
        break;
      case "Home":
        e.preventDefault();
        if (rows[0]) focusRow(rows[0].node.id);
        break;
      case "End":
        e.preventDefault();
        if (rows.length) focusRow(rows[rows.length - 1].node.id);
        break;
      case "ArrowRight":
        e.preventDefault();
        if (childTypeOf(node.type)) {
          if (collapsed.has(id)) expand(id);
          else if (node.children?.length) focusRow(node.children[0].id);
        }
        break;
      case "ArrowLeft":
        e.preventDefault();
        if (childTypeOf(node.type) && !collapsed.has(id)) toggle(id);
        else if (node.parentId) focusRow(node.parentId);
        break;
      case "Enter":
      case " ":
        e.preventDefault();
        useTreeStore.getState().selectNode(id);
        if (node.type === NodeType.NodeScene) void useSceneStore.getState().openScene(id);
        else toggle(id);
        break;
      case "Delete":
        e.preventDefault();
        setDeleteId(id);
        break;
      case "ContextMenu":
        e.preventDefault();
        setMenu({ id, anchor: rowEl });
        break;
      case "F10":
        if (e.shiftKey) {
          e.preventDefault();
          setMenu({ id, anchor: rowEl });
        }
        break;
      default:
        break;
    }
  };

  const menuNode = menu ? findNode(tree, menu.id) : null;
  const deleteNodeData = deleteId ? findNode(tree, deleteId) : null;

  const siblingCount = (parentId: string | null) =>
    parentId === null ? tree.length : (findNode(tree, parentId)?.children?.length ?? 0);
  const posInSet = (parentId: string | null, id: string) => {
    const list = parentId === null ? tree : (findNode(tree, parentId)?.children ?? []);
    return list.findIndex((n) => n.id === id) + 1;
  };

  return (
    <Stack sx={{ height: "100%", minHeight: 0 }}>
      <Stack
        direction="row"
        sx={{ alignItems: "center", justifyContent: "space-between", px: 1.5, py: 1 }}
      >
        <Typography variant="subtitle2" component="h2">
          Manoscritto
        </Typography>
        <Button size="small" onClick={() => void create(null, NodeType.NodeAct)} disabled={busy}>
          Nuovo atto
        </Button>
      </Stack>
      <Divider />

      {error && (
        <Alert severity="error" onClose={clearError} sx={{ m: 1 }} role="alert">
          {error}
        </Alert>
      )}

      <Box sx={{ flex: 1, overflow: "auto", p: 0.5 }}>
        {status === "loading" && tree.length === 0 ? (
          <Stack direction="row" spacing={1} sx={{ p: 1.5, alignItems: "center" }}>
            <CircularProgress size={16} />
            <Typography variant="body2">Caricamento…</Typography>
          </Stack>
        ) : tree.length === 0 && status !== "error" ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 1.5 }}>
            Il manoscritto è vuoto. Crea il primo atto per iniziare.
          </Typography>
        ) : (
          <Box
            ref={containerRef}
            role="tree"
            aria-label="Struttura del manoscritto"
            onKeyDown={onTreeKeyDown}
          >
            {rows.map(({ node, depth }) => (
              <NavigatorRow
                key={node.id}
                node={node}
                depth={depth}
                posInSet={posInSet(node.parentId, node.id)}
                setSize={siblingCount(node.parentId)}
                expanded={childTypeOf(node.type) ? !collapsed.has(node.id) : undefined}
                selected={node.id === currentSceneId}
                tabbable={node.id === tabStopId}
                renaming={node.id === renamingId}
                dragging={node.id === draggingId}
                dropZone={hint && hint.id === node.id ? hint.zone : null}
                actions={actions}
                dnd={dnd}
              />
            ))}
          </Box>
        )}
        {status === "error" && (
          <Button size="small" onClick={() => void load()} sx={{ m: 1 }}>
            Riprova
          </Button>
        )}
      </Box>

      <BibleSummary />

      <NodeMenu
        tree={tree}
        node={menuNode}
        anchor={menu?.anchor ?? null}
        onClose={(after) => {
          afterMenu.current = after ?? null;
          menu?.anchor.focus();
          setMenu(null);
        }}
        onExited={() => {
          const fn = afterMenu.current;
          afterMenu.current = null;
          if (fn) setTimeout(fn, 0);
        }}
        onRename={(id) => setRenamingId(id)}
        onCreate={(id, type) => void create(id, type)}
        onMove={moveStep}
        onMoveInto={(id, parentId, index) => void doMove(id, parentId, index)}
        onDelete={(id) => setDeleteId(id)}
      />

      <Dialog
        open={Boolean(deleteNodeData)}
        onClose={() => setDeleteId(null)}
        aria-labelledby="delete-title"
      >
        <DialogTitle id="delete-title">
          {deleteNodeData
            ? `Eliminare ${TYPE_LABEL[deleteNodeData.type]} «${deleteNodeData.title}»?`
            : ""}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {deleteNodeData && countDescendants(deleteNodeData) > 0
              ? `L'eliminazione cancella anche tutti gli elementi contenuti (${countDescendants(deleteNodeData)}) e il testo delle loro scene. `
              : deleteNodeData?.type === NodeType.NodeScene
                ? "Verrà eliminato anche il testo della scena. "
                : ""}
            L'operazione non si può annullare.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteId(null)}>Annulla</Button>
          <Button color="error" variant="contained" onClick={() => void confirmDelete()}>
            Elimina
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
