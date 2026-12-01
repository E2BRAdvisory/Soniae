import { memo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import {
  Box,
  Chip,
  CircularProgress,
  IconButton,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { NodeType, type TreeNode } from "../../lib/backend";
import { visuallyHidden } from "../../lib/a11y";
import { STATUS_BADGE, STATUS_COLOR, STATUS_ICON, STATUS_LABEL, TYPE_LABEL } from "./labels";
import { AddIcon, CheckCircleIcon, ChevronRightIcon, ExpandMoreIcon, MoreVertIcon } from "./icons";
import { usePipelineStore } from "../../stores/pipelineStore";
import { childTypeOf, displayWordCount, type DropZone } from "./treeOps";

export interface RowDnd {
  onDragStart: (e: DragEvent<HTMLElement>, id: string) => void;
  onDragOver: (e: DragEvent<HTMLElement>, id: string) => void;
  onDragLeave: (e: DragEvent<HTMLElement>, id: string) => void;
  onDrop: (e: DragEvent<HTMLElement>, id: string) => void;
  onDragEnd: () => void;
}

export interface RowActions {
  onActivate: (id: string) => void;
  onFocusRow: (id: string) => void;
  onToggle: (id: string) => void;
  onStartRename: (id: string) => void;
  onCommitRename: (id: string, title: string) => void;
  onCancelRename: () => void;
  onAddChild: (id: string) => void;
  onOpenMenu: (id: string, anchor: HTMLElement) => void;
}

interface Props {
  node: TreeNode;
  depth: number;
  posInSet: number;
  setSize: number;
  /** undefined for scenes (they cannot be expanded). */
  expanded: boolean | undefined;
  selected: boolean;
  tabbable: boolean;
  renaming: boolean;
  dragging: boolean;
  dropZone: DropZone | null;
  actions: RowActions;
  dnd: RowDnd;
}

function RenameField({
  initial,
  onCommit,
  onCancel,
}: {
  initial: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  // Enter/Escape finish the edit; the blur that follows the unmount must not commit twice.
  const done = useRef(false);
  const finish = (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    if (commit) onCommit(value);
    else onCancel();
  };
  return (
    <TextField
      autoFocus
      size="small"
      variant="standard"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      onClick={(e) => e.stopPropagation()}
      slotProps={{ htmlInput: { "aria-label": "Nuovo titolo" } }}
      sx={{ flex: 1, minWidth: 0 }}
    />
  );
}

function NavigatorRowImpl({
  node,
  depth,
  posInSet,
  setSize,
  expanded,
  selected,
  tabbable,
  renaming,
  dragging,
  dropZone,
  actions,
  dnd,
}: Props) {
  const isScene = node.type === NodeType.NodeScene;
  const childType = childTypeOf(node.type);
  const words = displayWordCount(node);
  // Only the status: chunks do not re-render the row.
  const job = usePipelineStore((s) => (isScene ? s.byScene[node.id]?.status : undefined));
  const jobBadge =
    job === "starting" || job === "running"
      ? "In generazione"
      : job === "completed"
        ? "Proposta pronta"
        : null;

  // Full status name for assistive technology; the row shows only the marker and a short badge.
  const statusName = isScene && node.status ? STATUS_LABEL[node.status].toLowerCase() : "";

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed inside the rename field or on inner buttons are not row shortcuts.
    if (e.target !== e.currentTarget) return;
    if (e.key === "F2") {
      e.preventDefault();
      actions.onStartRename(node.id);
    }
  };

  return (
    <Box
      role="treeitem"
      aria-level={depth + 1}
      aria-posinset={posInSet}
      aria-setsize={setSize}
      aria-expanded={expanded}
      aria-selected={isScene ? selected : undefined}
      aria-label={`${TYPE_LABEL[node.type]} ${node.title}${jobBadge ? `, ${jobBadge.toLowerCase()}` : ""}${statusName ? `, ${statusName}` : ""}`}
      data-node-id={node.id}
      tabIndex={tabbable ? 0 : -1}
      draggable={!renaming}
      onClick={() => actions.onActivate(node.id)}
      onFocus={(e) => {
        if (e.target === e.currentTarget) actions.onFocusRow(node.id);
      }}
      onDoubleClick={() => actions.onStartRename(node.id)}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        actions.onOpenMenu(node.id, e.currentTarget);
      }}
      onDragStart={(e) => dnd.onDragStart(e, node.id)}
      onDragOver={(e) => dnd.onDragOver(e, node.id)}
      onDragLeave={(e) => dnd.onDragLeave(e, node.id)}
      onDrop={(e) => dnd.onDrop(e, node.id)}
      onDragEnd={dnd.onDragEnd}
      sx={(theme) => ({
        display: "flex",
        alignItems: "center",
        gap: 0.5,
        pl: 0.5 + depth * 1.75,
        pr: 0.5,
        minHeight: 34,
        cursor: "pointer",
        borderRadius: 1,
        position: "relative",
        opacity: dragging ? 0.45 : 1,
        bgcolor: selected ? theme.palette.action.selected : "transparent",
        outline: dropZone === "inside" ? `2px solid ${theme.palette.primary.main}` : "none",
        outlineOffset: -2,
        boxShadow:
          dropZone === "before"
            ? `inset 0 2px 0 0 ${theme.palette.primary.main}`
            : dropZone === "after"
              ? `inset 0 -2px 0 0 ${theme.palette.primary.main}`
              : "none",
        "&:hover": {
          bgcolor: selected ? theme.palette.action.selected : theme.palette.action.hover,
        },
        "&:focus-visible": {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: -2,
        },
      })}
    >
      {expanded === undefined ? (
        <Box sx={{ width: 28, flexShrink: 0 }} />
      ) : (
        <IconButton
          size="small"
          tabIndex={-1}
          aria-label={`${expanded ? "Comprimi" : "Espandi"} ${node.title}`}
          onClick={(e) => {
            e.stopPropagation();
            actions.onToggle(node.id);
          }}
          sx={{ flexShrink: 0 }}
        >
          {expanded ? <ExpandMoreIcon fontSize="small" /> : <ChevronRightIcon fontSize="small" />}
        </IconButton>
      )}

      {renaming ? (
        <RenameField
          initial={node.title}
          onCommit={(t) => actions.onCommitRename(node.id, t)}
          onCancel={actions.onCancelRename}
        />
      ) : (
        <Typography
          variant="body2"
          noWrap
          title={node.title}
          // The title has priority: the badges give way (they never squeeze it to «I.»).
          sx={{ flex: "1 1 0", minWidth: "7ch", fontWeight: isScene ? 400 : 600 }}
        >
          {node.title}
        </Typography>
      )}

      {jobBadge && (
        // Icon only: the text is the tooltip and the accessible name (also in the row label).
        <Tooltip title={jobBadge}>
          <Box
            role="img"
            aria-label={jobBadge}
            sx={{
              display: "inline-flex",
              flexShrink: 0,
              color: job === "completed" ? "success.main" : "info.main",
            }}
          >
            {job === "completed" ? (
              <CheckCircleIcon fontSize="small" />
            ) : (
              <CircularProgress size={14} color="inherit" aria-hidden />
            )}
          </Box>
        </Tooltip>
      )}
      {isScene && node.status && (
        <Chip
          size="small"
          label={STATUS_BADGE[node.status]}
          role="img"
          aria-label={STATUS_LABEL[node.status]}
          title={STATUS_LABEL[node.status]}
          icon={
            <Box component="span" aria-hidden sx={{ fontSize: "0.75rem", lineHeight: 1 }}>
              {STATUS_ICON[node.status]}
            </Box>
          }
          color={STATUS_COLOR[node.status]}
          variant="outlined"
          sx={{
            height: 20,
            fontSize: "0.7rem",
            flexShrink: 1,
            minWidth: 0,
            maxWidth: 84,
            "& .MuiChip-icon": { ml: 0.75, mr: -0.25 },
          }}
        />
      )}
      <Typography
        variant="caption"
        color="text.secondary"
        sx={{ flexShrink: 0, minWidth: 28, textAlign: "right" }}
      >
        {words}
        <Box component="span" sx={visuallyHidden}>
          {" "}
          parole
        </Box>
      </Typography>

      {childType && (
        <IconButton
          size="small"
          tabIndex={-1}
          aria-label={`Aggiungi ${TYPE_LABEL[childType]} a ${node.title}`}
          onClick={(e) => {
            e.stopPropagation();
            actions.onAddChild(node.id);
          }}
        >
          <AddIcon fontSize="small" />
        </IconButton>
      )}
      <IconButton
        size="small"
        tabIndex={-1}
        aria-label={`Azioni per ${node.title}`}
        aria-haspopup="menu"
        onClick={(e) => {
          e.stopPropagation();
          actions.onOpenMenu(node.id, e.currentTarget);
        }}
      >
        <MoreVertIcon fontSize="small" />
      </IconButton>
    </Box>
  );
}

export const NavigatorRow = memo(NavigatorRowImpl);
