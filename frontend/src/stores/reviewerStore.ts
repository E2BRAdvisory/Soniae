/**
 * Reviewer reports of the open scene (ADR 0014, FR-03): the Inspector Revisore
 * reads them from here.
 *
 * Rules:
 *  - the reports come from ListRevisionReviews (newest first) and from the live
 *    soniae:reviewer:report event, which pipelineStore routes here after
 *    filtering it by sceneId and jobId. A live report is kept until the stored
 *    list contains the same revision, so a reload that started before the event
 *    cannot drop it;
 *  - the highlight of a quote in the editor (a «rilievo» clicked in the panel) is
 *    a request: the editor applies it, answers with the number of matches and
 *    clears it by itself when the text changes. A new scene or project drops it;
 *  - only the newest load writes (seq), and reset() invalidates the ones in flight.
 */
import { create } from "zustand";
import { StudioService, type ReviewReport } from "../lib/backend";
import type { ReviewerReportEvent } from "../lib/events";
import { userMessage } from "../lib/errors";

type LoadStatus = "idle" | "loading" | "ready" | "error";

export interface ReviewItem {
  /** Stored id, or `live:<revisionId>` for a report that arrived by event. */
  id: string;
  revisionId: string;
  jobId: string;
  score: number;
  report: ReviewReport;
  createdAt: string;
}

export interface HighlightRequest {
  /** Changes at every request: the same quote can be asked twice. */
  nonce: number;
  quotes: string[];
}

interface ReviewerState {
  sceneId: string | null;
  items: ReviewItem[];
  status: LoadStatus;
  error: string | null;
  highlight: HighlightRequest | null;
  /** Quotes found in the editor for the current request (null while unknown). */
  highlightMatches: number | null;

  load: (sceneId: string) => Promise<void>;
  /** Loads only if `sceneId` is the scene shown (after a job ended). */
  refresh: (sceneId: string) => Promise<void>;
  applyReport: (ev: ReviewerReportEvent) => void;
  requestHighlight: (quotes: string[]) => void;
  setHighlightMatches: (n: number) => void;
  clearHighlight: () => void;
  reset: () => void;
}

let seq = 0;
let nonce = 0;

const LIVE = "live:";

export const useReviewerStore = create<ReviewerState>()((set, get) => ({
  sceneId: null,
  items: [],
  status: "idle",
  error: null,
  highlight: null,
  highlightMatches: null,

  load: async (sceneId) => {
    const mine = ++seq;
    if (get().sceneId !== sceneId) {
      set({
        sceneId,
        items: [],
        status: "loading",
        error: null,
        highlight: null,
        highlightMatches: null,
      });
    } else {
      set({ error: null });
    }
    try {
      const list = await StudioService.ListRevisionReviews(sceneId);
      if (mine !== seq) return;
      const stored: ReviewItem[] = (list ?? []).map((r) => ({
        id: r.id,
        revisionId: r.revisionId,
        jobId: r.jobId,
        score: r.score,
        report: r.report,
        createdAt: r.createdAt,
      }));
      const known = new Set(stored.map((r) => r.revisionId));
      const live = get().items.filter((r) => r.id.startsWith(LIVE) && !known.has(r.revisionId));
      set({ items: [...live, ...stored], status: "ready" });
    } catch (err) {
      if (mine === seq) set({ status: "error", error: userMessage(err) });
    }
  },

  refresh: async (sceneId) => {
    if (get().sceneId === sceneId) await get().load(sceneId);
  },

  applyReport: (ev) => {
    if (get().sceneId !== ev.sceneId) return;
    const item: ReviewItem = {
      id: LIVE + ev.revisionId,
      revisionId: ev.revisionId,
      jobId: ev.jobId,
      score: ev.report.score,
      report: ev.report,
      createdAt: new Date().toISOString(),
    };
    set((s) => ({ items: [item, ...s.items.filter((r) => r.revisionId !== ev.revisionId)] }));
  },

  requestHighlight: (quotes) => {
    const q = quotes.map((t) => t.trim()).filter((t) => t !== "");
    if (q.length === 0) return;
    set({ highlight: { nonce: ++nonce, quotes: q }, highlightMatches: null });
  },

  setHighlightMatches: (n) => set({ highlightMatches: n }),

  clearHighlight: () => set({ highlight: null, highlightMatches: null }),

  reset: () => {
    seq++;
    set({
      sceneId: null,
      items: [],
      status: "idle",
      error: null,
      highlight: null,
      highlightMatches: null,
    });
  },
}));
