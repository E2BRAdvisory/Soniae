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
  JobStatus,
  NodeType,
  PipelineMode,
  SceneStatus,
} from "../bindings/github.com/efremropelato/soniae/internal/domain";
export type {
  BibleEntry,
  BibleEntryInput,
  Draft,
  JobInfo,
  Node,
  ProjectMeta,
  ProjectSettings,
  ReviewCriterion,
  RevisionSummary,
  Revision,
  Scene,
  TreeNode,
} from "../bindings/github.com/efremropelato/soniae/internal/domain";
