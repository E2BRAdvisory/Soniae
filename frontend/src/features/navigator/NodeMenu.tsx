import { Divider, ListSubheader, Menu, MenuItem } from "@mui/material";
import { NodeType, type TreeNode } from "../../lib/backend";
import { childTypeOf, reparentOptions, siblingsOf } from "./treeOps";

interface Props {
  tree: TreeNode[];
  node: TreeNode | null;
  anchor: HTMLElement | null;
  /** after: runs when the menu is gone (used for actions that take the focus). */
  onClose: (after?: () => void) => void;
  onExited: () => void;
  onRename: (id: string) => void;
  onCreate: (id: string, type: NodeType) => void;
  onMove: (id: string, direction: "up" | "down") => void;
  onMoveInto: (id: string, parentId: string, index: number) => void;
  onDelete: (id: string) => void;
}

/** Context menu of a tree node: the keyboard/menu alternative to drag and drop. */
export function NodeMenu({
  tree,
  node,
  anchor,
  onClose,
  onExited,
  onRename,
  onCreate,
  onMove,
  onMoveInto,
  onDelete,
}: Props) {
  // The action runs once the menu has left the screen (see the Navigator): its
  // focus trap would otherwise steal the focus from what the action opens.
  const run = (fn: () => void) => () => onClose(fn);
  const items = [];
  if (node) {
    const childType = childTypeOf(node.type);
    const { siblings, index } = siblingsOf(tree, node);
    const options = reparentOptions(tree, node.id);
    items.push(
      <MenuItem key="rename" onClick={run(() => onRename(node.id))}>
        Rinomina
      </MenuItem>,
    );
    if (childType) {
      items.push(
        <MenuItem key="add" onClick={run(() => onCreate(node.id, childType))}>
          {childType === NodeType.NodeChapter ? "Nuovo capitolo" : "Nuova scena"}
        </MenuItem>,
      );
    }
    items.push(
      <MenuItem key="up" disabled={index <= 0} onClick={run(() => onMove(node.id, "up"))}>
        Sposta su
      </MenuItem>,
      <MenuItem
        key="down"
        disabled={index < 0 || index >= siblings.length - 1}
        onClick={run(() => onMove(node.id, "down"))}
      >
        Sposta giù
      </MenuItem>,
    );
    if (options.length > 0) {
      items.push(
        <ListSubheader key="into-h" component="div" sx={{ lineHeight: "32px" }}>
          Sposta in
        </ListSubheader>,
      );
      for (const o of options) {
        items.push(
          <MenuItem
            key={`into-${o.parent.id}`}
            onClick={run(() => onMoveInto(node.id, o.parent.id, (o.parent.children ?? []).length))}
          >
            {o.label}
          </MenuItem>,
        );
      }
    }
    items.push(
      <Divider key="div" />,
      <MenuItem key="delete" onClick={run(() => onDelete(node.id))} sx={{ color: "error.main" }}>
        Elimina…
      </MenuItem>,
    );
  }
  return (
    <Menu
      open={Boolean(node && anchor)}
      anchorEl={anchor}
      onClose={() => onClose()}
      // The Navigator puts the focus back itself: restoring it after a rename
      // started would blur the new field and end the edit.
      disableRestoreFocus
      slotProps={{
        list: { "aria-label": "Azioni sul nodo" },
        transition: { onExited },
      }}
    >
      {items}
    </Menu>
  );
}
