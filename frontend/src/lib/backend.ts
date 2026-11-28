/**
 * Single entry point to the generated Go bindings (src/bindings is never
 * edited by hand). Stores and components import services and domain types
 * from here, so the long generated path lives in one place.
 */
export {
  AppService,
  ProjectService,
  ProviderService,
  StudioService,
} from "../bindings/github.com/efremropelato/soniae/internal/services";
export type { RecentProject } from "../bindings/github.com/efremropelato/soniae/internal/services";
export {
  AuthorType,
  BibleCategory,
  NodeType,
  SceneStatus,
} from "../bindings/github.com/efremropelato/soniae/internal/domain";
export type {
  BibleEntry,
  BibleEntryInput,
  Draft,
  Node,
  ProjectMeta,
  ProjectSettings,
  ReviewCriterion,
  RevisionSummary,
  Scene,
  TreeNode,
} from "../bindings/github.com/efremropelato/soniae/internal/domain";
