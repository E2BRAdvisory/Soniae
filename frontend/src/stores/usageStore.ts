/**
 * Token consumption shown in the Model Matrix window (TR-05): totals per role,
 * provider and model for a period, the latest calls and a live update from
 * soniae:usage.
 *
 * Rules:
 *  - the data lives in the open project (Go): without one the backend answers
 *    no_project_open and the store says so instead of showing an error;
 *  - a full reload happens at start, on a period change and when the project
 *    changes; between reloads every soniae:usage event is added to the totals
 *    (no refetch per call);
 *  - the latest answer wins (`loadSeq`); an event that arrives while a load is
 *    in flight may or may not be in its answer, so the load is repeated once
 *    instead of guessing (no double count, no lost call);
 *  - "session" means since this window opened: the Matrix window is a separate
 *    WebView and the app start time is not part of the backend contract.
 */
import { create } from "zustand";
import { StudioService, type UsageEntry, type UsageTotals } from "../lib/backend";
import { toAppError, userMessage } from "../lib/errors";
import type { UsageEvent } from "../lib/events";

export type UsagePeriod = "session" | "day" | "all";
type UsageStatus = "idle" | "loading" | "ready" | "no_project" | "error";

/** How many latest calls the window lists. */
export const RECENT_LIMIT = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

interface UsageState {
  status: UsageStatus;
  /** Last load failure (Italian). */
  error: string | null;
  period: UsagePeriod;
  /** Window start: the lower bound of the "session" period (ISO 8601). */
  sessionStart: string;
  totals: UsageTotals[];
  recent: UsageEntry[];

  /** Marks the start of the session and loads. Call when the window opens. */
  start: () => Promise<void>;
  load: () => Promise<void>;
  setPeriod: (p: UsagePeriod) => Promise<void>;
  /** Adds one soniae:usage event to totals and recent list. */
  applyEvent: (ev: UsageEvent) => void;
  reset: () => void;
}

let loadSeq = 0;
let inFlight = false;
/** True when an event arrived while a load was in flight: that load is repeated. */
let eventDuringLoad = false;
let liveCounter = 0;
/**
 * Calls that reported a time to first token, by totals row. The backend averages
 * only those: the weight of a row loaded from it is approximated by its calls.
 */
const ttftCalls = new Map<string, number>();

const rowKey = (t: { role: string; providerId: string; model: string }) =>
  `${t.role}|${t.providerId}|${t.model}`;

function sinceFor(period: UsagePeriod, sessionStart: string): string {
  if (period === "session") return sessionStart;
  if (period === "day") return new Date(Date.now() - DAY_MS).toISOString();
  return "";
}

const initial = {
  status: "idle" as UsageStatus,
  error: null,
  period: "session" as UsagePeriod,
  totals: [] as UsageTotals[],
  recent: [] as UsageEntry[],
};

export const useUsageStore = create<UsageState>()((set, get) => ({
  ...initial,
  sessionStart: new Date().toISOString(),

  start: async () => {
    set({ sessionStart: new Date().toISOString() });
    await get().load();
  },

  load: async () => {
    const seq = ++loadSeq;
    inFlight = true;
    eventDuringLoad = false;
    if (get().status === "idle" || get().status === "error")
      set({ status: "loading", error: null });
    try {
      const { period, sessionStart } = get();
      const [totals, recent] = await Promise.all([
        StudioService.UsageSummary(sinceFor(period, sessionStart)),
        StudioService.RecentUsage(RECENT_LIMIT),
      ]);
      if (seq !== loadSeq) return;
      inFlight = false;
      ttftCalls.clear();
      for (const t of totals ?? []) if (t.avgTtftMs > 0) ttftCalls.set(rowKey(t), t.calls);
      set({ status: "ready", error: null, totals: totals ?? [], recent: recent ?? [] });
      if (eventDuringLoad) void get().load();
    } catch (err) {
      if (seq !== loadSeq) return;
      inFlight = false;
      ttftCalls.clear();
      if (toAppError(err).code === "no_project_open") {
        set({ status: "no_project", error: null, totals: [], recent: [] });
      } else {
        set({ status: "error", error: userMessage(err) });
      }
    }
  },

  setPeriod: async (period) => {
    if (get().period === period) return;
    set({ period });
    await get().load();
  },

  applyEvent: (ev) => {
    if (inFlight) {
      eventDuringLoad = true;
      return;
    }
    if (get().status !== "ready") return;
    set((s) => {
      const key = rowKey(ev);
      const totals = [...s.totals];
      const i = totals.findIndex((t) => rowKey(t) === key);
      const prev = i >= 0 ? totals[i] : undefined;
      const calls = (prev?.calls ?? 0) + 1;
      const prevTtft = ttftCalls.get(key) ?? 0;
      let avgTtftMs = prev?.avgTtftMs ?? 0;
      if (ev.ttftMs > 0) {
        avgTtftMs = (avgTtftMs * prevTtft + ev.ttftMs) / (prevTtft + 1);
        ttftCalls.set(key, prevTtft + 1);
      }
      const next: UsageTotals = {
        role: ev.role,
        providerId: ev.providerId,
        model: ev.model,
        calls,
        tokensIn: (prev?.tokensIn ?? 0) + ev.tokensIn,
        tokensOut: (prev?.tokensOut ?? 0) + ev.tokensOut,
        tokensCached: (prev?.tokensCached ?? 0) + ev.tokensCached,
        tokensCacheWrite: (prev?.tokensCacheWrite ?? 0) + ev.tokensCacheWrite,
        avgTtftMs,
        avgDurationMs: ((prev?.avgDurationMs ?? 0) * (calls - 1) + ev.durationMs) / calls,
        lastAt: ev.at,
      };
      if (i >= 0) totals[i] = next;
      else totals.push(next);
      const entry: UsageEntry = {
        id: `live-${ev.jobId}-${++liveCounter}`,
        jobId: ev.jobId,
        sceneId: ev.sceneId,
        role: ev.role,
        providerId: ev.providerId,
        model: ev.model,
        tokensIn: ev.tokensIn,
        tokensOut: ev.tokensOut,
        tokensCached: ev.tokensCached,
        tokensCacheWrite: ev.tokensCacheWrite,
        ttftMs: ev.ttftMs,
        durationMs: ev.durationMs,
        createdAt: ev.at,
      };
      return { totals, recent: [entry, ...s.recent].slice(0, RECENT_LIMIT) };
    });
  },

  reset: () => {
    loadSeq++;
    inFlight = false;
    eventDuringLoad = false;
    ttftCalls.clear();
    set({ ...initial, sessionStart: new Date().toISOString() });
  },
}));
