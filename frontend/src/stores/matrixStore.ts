/**
 * State of the Model Matrix window (FR-02): providers, role matrix, models
 * discovered per provider and the startup warnings.
 *
 * Rules:
 *  - provider reachability (CheckProviders) and the last connection test are kept
 *    here, dropped when the provider changes;
 *  - this window is a separate WebView: nothing is shared in memory with the
 *    Main Studio. The configuration lives in Go; `load` is called at start and
 *    on every soniae:config:changed, and the latest answer wins (`loadSeq`);
 *  - an API key is never stored here: `setApiKey` only forwards it to the
 *    backend (keyring) and the store keeps just `hasApiKey` from ListProviders;
 *  - every action resolves with a result carrying an Italian message, so the
 *    forms can show it next to the control that caused it.
 */
import { create } from "zustand";
import {
  ProviderService,
  type ConnectionTest,
  type CritiqueTestInput,
  type CritiqueTestResult,
  type ModelInfo,
  type ProviderConfig,
  type ProviderStatus,
  type RoleMatrix,
} from "../lib/backend";
import { toAppError, userMessage, type ErrorCode } from "../lib/errors";

type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface Failure {
  error: string;
  code: ErrorCode;
}

type Result<T> = T | Failure;

export function isFailure(r: unknown): r is Failure {
  return typeof r === "object" && r !== null && "error" in r && "code" in r;
}

function failure(err: unknown): Failure {
  return { error: userMessage(err), code: toAppError(err).code };
}

/** The last connection test of a provider, kept so it survives a change of selection. */
export interface LastTest {
  model: string;
  test: ConnectionTest;
}

interface MatrixState {
  status: LoadStatus;
  /** Last load failure (Italian); the previous data stays visible. */
  error: string | null;
  providers: ProviderConfig[];
  matrix: RoleMatrix | null;
  /** Models discovered in this session, by provider id. */
  models: Record<string, ModelInfo[]>;
  warnings: string[];
  /** Last reachability check per provider id (CheckProviders). */
  statuses: Record<string, ProviderStatus>;
  /** A CheckProviders call is in flight. */
  checking: boolean;
  /** The whole CheckProviders call failed (Italian message). */
  checkError: string | null;
  /** Last TestConnection result per provider id (TTFT). */
  lastTests: Record<string, LastTest>;

  /** Reloads providers and matrix (start, soniae:config:changed, retry). */
  load: () => Promise<void>;
  loadWarnings: () => Promise<void>;
  dismissWarnings: () => void;
  saveProvider: (input: ProviderConfig) => Promise<Result<{ provider: ProviderConfig }>>;
  deleteProvider: (id: string) => Promise<Result<{ ok: true }>>;
  /** Sends the key to the backend; an empty key removes it. The key is not kept. */
  setApiKey: (providerId: string, key: string) => Promise<Result<{ ok: true }>>;
  discover: (providerId: string) => Promise<Result<{ models: ModelInfo[] }>>;
  testConnection: (providerId: string, model: string) => Promise<Result<{ test: ConnectionTest }>>;
  /** Verifies every provider (reachability, latency, model count). */
  checkProviders: () => Promise<void>;
  /** Runs the Reviewer prompt on a passage (nothing is stored by the backend). */
  testCritique: (input: CritiqueTestInput) => Promise<Result<{ result: CritiqueTestResult }>>;
  saveMatrix: (m: RoleMatrix) => Promise<Result<{ matrix: RoleMatrix }>>;
  reset: () => void;
}

/** Bumped by every load: an older, slower answer never overwrites a newer one. */
let loadSeq = 0;
/** Same for checkProviders. */
let checkSeq = 0;

const initial = {
  status: "idle" as LoadStatus,
  error: null,
  providers: [] as ProviderConfig[],
  matrix: null,
  models: {} as Record<string, ModelInfo[]>,
  warnings: [] as string[],
  statuses: {} as Record<string, ProviderStatus>,
  checking: false,
  checkError: null,
  lastTests: {} as Record<string, LastTest>,
};

export const useMatrixStore = create<MatrixState>()((set, get) => ({
  ...initial,

  load: async () => {
    const seq = ++loadSeq;
    if (get().status !== "ready") set({ status: "loading", error: null });
    try {
      const [providers, matrix] = await Promise.all([
        ProviderService.ListProviders(),
        ProviderService.GetRoleMatrix(),
      ]);
      if (seq !== loadSeq) return;
      const list = providers ?? [];
      set((s) => {
        // Discovered models are dropped when their provider is gone or points elsewhere.
        const models: Record<string, ModelInfo[]> = {};
        for (const p of list) {
          const before = s.providers.find((q) => q.id === p.id);
          const kept = s.models[p.id];
          if (kept && before && before.baseUrl === p.baseUrl && before.kind === p.kind) {
            models[p.id] = kept;
          }
        }
        // Check and test results go stale when the provider is gone, points elsewhere or its key changed.
        const statuses: Record<string, ProviderStatus> = {};
        const lastTests: Record<string, LastTest> = {};
        for (const p of list) {
          const before = s.providers.find((q) => q.id === p.id);
          if (
            before &&
            before.baseUrl === p.baseUrl &&
            before.kind === p.kind &&
            before.hasApiKey === p.hasApiKey
          ) {
            const st = s.statuses[p.id];
            const lt = s.lastTests[p.id];
            if (st) statuses[p.id] = st;
            if (lt) lastTests[p.id] = lt;
          }
        }
        return {
          providers: list,
          matrix,
          models,
          statuses,
          lastTests,
          status: "ready",
          error: null,
        };
      });
    } catch (err) {
      if (seq !== loadSeq) return;
      set((s) => ({
        status: s.status === "ready" ? "ready" : "error",
        error: userMessage(err),
      }));
    }
  },

  loadWarnings: async () => {
    try {
      const w = await ProviderService.GetConfigWarnings();
      set({ warnings: w ?? [] });
    } catch {
      // Warnings are informative: a failure must not block the window.
    }
  },

  dismissWarnings: () => set({ warnings: [] }),

  saveProvider: async (input) => {
    try {
      const provider = await ProviderService.SaveProvider(input);
      await get().load();
      return { provider };
    } catch (err) {
      return failure(err);
    }
  },

  deleteProvider: async (id) => {
    try {
      await ProviderService.DeleteProvider(id);
      await get().load();
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  },

  setApiKey: async (providerId, key) => {
    try {
      await ProviderService.SetAPIKey(providerId, key);
      await get().load();
      return { ok: true };
    } catch (err) {
      return failure(err);
    }
  },

  discover: async (providerId) => {
    try {
      const models = (await ProviderService.DiscoverModels(providerId)) ?? [];
      set((s) => ({ models: { ...s.models, [providerId]: models } }));
      return { models };
    } catch (err) {
      return failure(err);
    }
  },

  testConnection: async (providerId, model) => {
    try {
      const test = await ProviderService.TestConnection(providerId, model);
      set((s) => ({ lastTests: { ...s.lastTests, [providerId]: { model, test } } }));
      return { test };
    } catch (err) {
      return failure(err);
    }
  },

  checkProviders: async () => {
    const seq = ++checkSeq;
    set({ checking: true, checkError: null });
    try {
      const list = (await ProviderService.CheckProviders()) ?? [];
      if (seq !== checkSeq) return;
      const statuses: Record<string, ProviderStatus> = {};
      for (const st of list) statuses[st.providerId] = st;
      set({ statuses, checking: false });
    } catch (err) {
      if (seq !== checkSeq) return;
      set({ checking: false, checkError: userMessage(err) });
    }
  },

  testCritique: async (input) => {
    try {
      return { result: await ProviderService.TestCritique(input) };
    } catch (err) {
      return failure(err);
    }
  },

  saveMatrix: async (m) => {
    try {
      const matrix = await ProviderService.SetRoleMatrix(m);
      set({ matrix });
      return { matrix };
    } catch (err) {
      return failure(err);
    }
  },

  reset: () => {
    loadSeq++;
    checkSeq++;
    set({ ...initial, models: {}, warnings: [], statuses: {}, lastTests: {} });
  },
}));
