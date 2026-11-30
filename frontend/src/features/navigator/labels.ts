import { NodeType, SceneStatus } from "../../lib/backend";

/** Italian label of a scene status (badge in the Navigator, selector in the Inspector). */
export const STATUS_LABEL: Record<SceneStatus, string> = {
  [SceneStatus.$zero]: "",
  [SceneStatus.StatusDraft]: "Bozza",
  [SceneStatus.StatusInReview]: "In Revisione",
  [SceneStatus.StatusNeedsRevision]: "Da Rivedere",
  [SceneStatus.StatusApproved]: "Approvata",
};

export const STATUS_COLOR: Record<SceneStatus, "default" | "info" | "warning" | "success"> = {
  [SceneStatus.$zero]: "default",
  [SceneStatus.StatusDraft]: "default",
  [SceneStatus.StatusInReview]: "info",
  [SceneStatus.StatusNeedsRevision]: "warning",
  [SceneStatus.StatusApproved]: "success",
};

/** Status marker of the Navigator rows (wireframe): ● approved, ◐ under review, ○ draft. */
export const STATUS_ICON: Record<SceneStatus, string> = {
  [SceneStatus.$zero]: "",
  [SceneStatus.StatusDraft]: "○",
  [SceneStatus.StatusInReview]: "◐",
  [SceneStatus.StatusNeedsRevision]: "◐",
  [SceneStatus.StatusApproved]: "●",
};

/** Short badge next to the marker (the full label is the accessible name). */
export const STATUS_BADGE: Record<SceneStatus, string> = {
  [SceneStatus.$zero]: "",
  [SceneStatus.StatusDraft]: "Bozza",
  [SceneStatus.StatusInReview]: "Rev",
  [SceneStatus.StatusNeedsRevision]: "Rev",
  [SceneStatus.StatusApproved]: "OK",
};

export const TYPE_LABEL: Record<NodeType, string> = {
  [NodeType.$zero]: "",
  [NodeType.NodeAct]: "atto",
  [NodeType.NodeChapter]: "capitolo",
  [NodeType.NodeScene]: "scena",
};

/** Default title of a node just created (the author renames it in place). */
export const DEFAULT_TITLE: Record<NodeType, string> = {
  [NodeType.$zero]: "",
  [NodeType.NodeAct]: "Nuovo atto",
  [NodeType.NodeChapter]: "Nuovo capitolo",
  [NodeType.NodeScene]: "Nuova scena",
};
