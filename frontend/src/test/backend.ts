/**
 * Test doubles for the Go bindings and the push events. Each test file wires
 * them in with:
 *
 *   vi.mock("<path>/bindings/github.com/efremropelato/soniae/internal/services",
 *     async () => (await import("<path>/test/backend")).servicesModule);
 *   vi.mock("<path>/lib/events", async (orig) => ({
 *     ...(await orig<typeof import("<path>/lib/events")>()),
 *     onEvent: (await import("<path>/test/backend")).onEvent,
 *   }));
 */
import { vi } from "vitest";
import type {
  BibleEntry,
  Draft,
  Node,
  ProjectSettings,
  ProviderConfig,
  ProviderStatus,
  RoleMatrix,
  ReviewReport,
  RoleProfile,
  Scene,
  TreeNode,
  UsageEntry,
  UIPrefs,
  UsageTotals,
} from "../lib/backend";

export const ProjectService = {
  GetProjectMeta: vi.fn(),
  GetOpenProject: vi.fn(),
  ListRecentProjects: vi.fn(),
  RemoveRecentProject: vi.fn(),
  ChooseProjectToOpen: vi.fn(),
  ChooseProjectToCreate: vi.fn(),
  OpenProject: vi.fn(),
  CreateProject: vi.fn(),
  CloseProject: vi.fn(),
  GetTree: vi.fn(),
  CreateNode: vi.fn(),
  UpdateNode: vi.fn(),
  MoveNode: vi.fn(),
  DeleteNode: vi.fn(),
  GetScene: vi.fn(),
  SaveDraft: vi.fn(),
  SnapshotScene: vi.fn(),
  GetRevision: vi.fn(),
  GetProjectSettings: vi.fn(),
  UpdateProjectMeta: vi.fn(),
  UpdateProjectSettings: vi.fn(),
  ListRevisions: vi.fn(),
  ListBible: vi.fn(),
  SaveBibleEntry: vi.fn(),
  DeleteBibleEntry: vi.fn(),
  LinkBible: vi.fn(),
  Search: vi.fn(),
  ChooseExportPath: vi.fn(),
  ExportManuscript: vi.fn(),
};

export const AppService = {
  GetUIPrefs: vi.fn(),
  SetUIPrefs: vi.fn(),
  FlushDone: vi.fn(),
  QuitWithoutSaving: vi.fn(),
  OpenModelMatrix: vi.fn(),
};

export const StudioService = {
  RunScenePipeline: vi.fn(),
  CancelJob: vi.fn(),
  GetJob: vi.fn(),
  ListJobs: vi.fn(),
  AcceptMerge: vi.fn(),
  ApproveScene: vi.fn(),
  ListRevisionReviews: vi.fn(),
  RestoreRevision: vi.fn(),
  UsageSummary: vi.fn(),
  RecentUsage: vi.fn(),
};

export const ProviderService = {
  ListProviders: vi.fn(),
  SaveProvider: vi.fn(),
  DeleteProvider: vi.fn(),
  SetAPIKey: vi.fn(),
  DiscoverModels: vi.fn(),
  TestConnection: vi.fn(),
  GetRoleMatrix: vi.fn(),
  SetRoleMatrix: vi.fn(),
  GetConfigWarnings: vi.fn(),
  CheckProviders: vi.fn(),
  TestCritique: vi.fn(),
};

export const servicesModule = {
  ProjectService,
  AppService,
  ProviderService,
  StudioService,
};

/** A rejection shaped like the RuntimeError of the real bindings. */
export function appError(code: string, message = code, extra: Record<string, unknown> = {}) {
  return Object.assign(new Error(message), { cause: { code, message, ...extra } });
}

type Handler = (data: never) => void;
const handlers = new Map<string, Set<Handler>>();

/** Replacement of lib/events onEvent: registers in a local map, returns the unsubscribe. */
export function onEvent(name: string, handler: Handler): () => void {
  let set = handlers.get(name);
  if (!set) handlers.set(name, (set = new Set()));
  set.add(handler);
  return () => {
    set.delete(handler);
  };
}

/** Delivers a simulated event to every current subscriber. */
export function emit(name: string, data: unknown): void {
  for (const h of [...(handlers.get(name) ?? [])]) (h as (d: unknown) => void)(data);
}

export function listenerCount(name: string): number {
  return handlers.get(name)?.size ?? 0;
}

/** Resets every mock to a quiet default: no project open, empty lists. */
export function resetBackend(): void {
  handlers.clear();
  for (const fn of [
    ...Object.values(ProjectService),
    ...Object.values(AppService),
    ...Object.values(StudioService),
    ...Object.values(ProviderService),
  ]) {
    fn.mockReset();
  }
  ProjectService.GetProjectMeta.mockRejectedValue(appError("no_project_open"));
  ProjectService.GetOpenProject.mockResolvedValue(null);
  ProjectService.ListRecentProjects.mockResolvedValue([]);
  ProjectService.RemoveRecentProject.mockResolvedValue(undefined);
  ProjectService.CloseProject.mockResolvedValue(undefined);
  ProjectService.GetTree.mockResolvedValue([]);
  ProjectService.ListBible.mockResolvedValue([]);
  ProjectService.ListRevisions.mockResolvedValue([]);
  ProjectService.GetProjectSettings.mockResolvedValue(settings());
  ProjectService.LinkBible.mockResolvedValue(undefined);
  ProjectService.Search.mockResolvedValue([]);
  ProjectService.DeleteBibleEntry.mockResolvedValue(undefined);
  AppService.FlushDone.mockResolvedValue(undefined);
  AppService.QuitWithoutSaving.mockResolvedValue(undefined);
  AppService.OpenModelMatrix.mockResolvedValue(undefined);
  AppService.GetUIPrefs.mockResolvedValue(uiPrefs());
  AppService.SetUIPrefs.mockResolvedValue(undefined);
  StudioService.CancelJob.mockResolvedValue(undefined);
  StudioService.ListJobs.mockResolvedValue([]);
  StudioService.ListRevisionReviews.mockResolvedValue([]);
  StudioService.UsageSummary.mockResolvedValue([]);
  StudioService.RecentUsage.mockResolvedValue([]);
  ProviderService.ListProviders.mockResolvedValue([]);
  ProviderService.GetRoleMatrix.mockResolvedValue(roleMatrix());
  ProviderService.GetConfigWarnings.mockResolvedValue([]);
  ProviderService.CheckProviders.mockResolvedValue([]);
}

/** The default UI preferences of the backend. */
export function uiPrefs(over: Partial<UIPrefs> = {}): UIPrefs {
  return { theme: "system", editorFontSize: 17, editorWidth: 760, typewriter: false, ...over };
}

/** A Reviewer report (ADR 0014): score 6, needs refine, no findings. */
export function reviewReport(over: Partial<ReviewReport> = {}): ReviewReport {
  return {
    score: 6,
    verdict: "needs_refine" as ReviewReport["verdict"],
    executive_summary: "Sintesi del Revisore.",
    sub_scores: { pacing: 6, dialogue: 6, consistency: 6, show_dont_tell: 6 },
    continuity_alerts: [],
    style_critiques: [],
    rewrite_instructions: [],
    ...over,
  };
}

export function roleMatrix(over: Partial<RoleMatrix> = {}): RoleMatrix {
  const base = { providerId: "", model: "", topP: null, systemPrompt: "", reasoningBudget: 0 };
  return {
    writer: {
      ...base,
      role: "writer" as RoleProfile["role"],
      temperature: 0.75,
      maxOutputTokens: 4096,
      contextWindow: 8192,
      reasoningEffort: "",
    },
    reviewer: {
      ...base,
      role: "reviewer" as RoleProfile["role"],
      temperature: 0.15,
      maxOutputTokens: 2048,
      contextWindow: 8192,
      reasoningEffort: "",
    },
    summarizer: {
      ...base,
      role: "summarizer" as RoleProfile["role"],
      temperature: 0.3,
      maxOutputTokens: 1024,
      contextWindow: 8192,
      reasoningEffort: "",
    },
    ...over,
  };
}

export function providerConfig(over: Partial<ProviderConfig> & { id: string }): ProviderConfig {
  return {
    name: over.id,
    kind: "openai_compatible" as ProviderConfig["kind"],
    baseUrl: "http://localhost:11434/v1",
    hasApiKey: false,
    ...over,
  };
}

export function providerStatus(
  over: Partial<ProviderStatus> & { providerId: string },
): ProviderStatus {
  return {
    ok: true,
    latencyMs: 42,
    modelCount: 3,
    errorCode: "",
    error: "",
    checkedAt: "2026-12-01T09:00:00Z",
    ...over,
  };
}

export function usageTotals(over: Partial<UsageTotals> = {}): UsageTotals {
  return {
    role: "writer" as UsageTotals["role"],
    providerId: "p1",
    model: "modello-a",
    calls: 1,
    tokensIn: 100,
    tokensOut: 50,
    tokensCached: 0,
    tokensCacheWrite: 0,
    avgTtftMs: 0,
    avgDurationMs: 0,
    lastAt: "2026-12-01T09:00:00Z",
    ...over,
  };
}

export function usageEntry(over: Partial<UsageEntry> & { id: string }): UsageEntry {
  return {
    jobId: "j1",
    sceneId: "s1",
    role: "writer" as UsageEntry["role"],
    providerId: "p1",
    model: "modello-a",
    tokensIn: 100,
    tokensOut: 50,
    tokensCached: 0,
    tokensCacheWrite: 0,
    ttftMs: 0,
    durationMs: 0,
    createdAt: "2026-12-01T09:00:00Z",
    ...over,
  };
}

export function settings(over: Partial<ProjectSettings> = {}): ProjectSettings {
  return {
    refineThreshold: 7,
    refineMaxLoops: 2,
    reviewCriteria: [],
    contextParagraphs: 3,
    ...over,
  };
}

export function bibleEntry(
  over: Partial<BibleEntry> & { id: string; category: BibleEntry["category"] },
): BibleEntry {
  return {
    name: over.id,
    summary: "",
    details: {},
    updatedAt: "2026-11-28T10:00:00Z",
    ...over,
  };
}

export function node(over: Partial<Node> & { id: string }): Node {
  return {
    parentId: null,
    type: "scene" as Node["type"],
    sortOrder: 1024,
    title: over.id,
    beatPrompt: "",
    summary: "",
    status: "draft" as Node["status"],
    activeRevisionId: null,
    wordCount: 0,
    ...over,
  };
}

export function treeNode(
  over: Partial<TreeNode> & { id: string },
  children: TreeNode[] = [],
): TreeNode {
  return { ...node(over), children };
}

export function draft(sceneId: string, contentMd: string, draftVersion = 1): Draft {
  return {
    sceneId,
    contentMd,
    baseRevisionId: null,
    draftVersion,
    updatedAt: "2026-11-28T10:00:00Z",
  };
}

export function scene(id: string, contentMd: string, draftVersion = 1): Scene {
  return {
    node: node({ id, title: `Scena ${id}` }),
    draft: draft(id, contentMd, draftVersion),
    bibleIds: null,
  };
}
