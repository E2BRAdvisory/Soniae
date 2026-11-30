/**
 * Feedback of the Summarizer job started by ApproveScene (ADR 0016).
 *
 * The approval does not depend on the job: when it fails the scene stays
 * approved and its summary is missing, and the author is told. One entry per
 * scene. The job is followed through its own stage and error events (filtered
 * by jobId and sceneId) and confirmed with GetJob, which also carries the facts
 * it extracted; the GetJob right after track() covers events that came before
 * the jobId was known. Everything is dropped when the project changes (reset).
 */
import { create } from "zustand";
import { JobStatus, StudioService } from "../lib/backend";
import { EVENTS, onEvent } from "../lib/events";
import { messageForCode, toAppError, type ErrorCode } from "../lib/errors";
import { useTreeStore } from "./treeStore";

export interface SummaryEntry {
  jobId: string;
  status: "running" | "completed" | "failed";
  /** Facts extracted from the scene (never written to the Story Bible). */
  facts: string[];
  /** Italian message of the failure. */
  error: string | null;
  errorCode: ErrorCode | null;
}

interface SummaryState {
  byScene: Record<string, SummaryEntry>;
  track: (sceneId: string, jobId: string) => void;
  /** The scene left «Approvata»: its summary is gone, so is the feedback. */
  clear: (sceneId: string) => void;
  reset: () => void;
}

let epoch = 0;

const get = () => useSummaryStore.getState();

function patch(sceneId: string, jobId: string, p: Partial<SummaryEntry>) {
  useSummaryStore.setState((s) => {
    const cur = s.byScene[sceneId];
    return cur && cur.jobId === jobId
      ? { byScene: { ...s.byScene, [sceneId]: { ...cur, ...p } } }
      : s;
  });
}

function current(sceneId: string, jobId: string, e: number): boolean {
  return e === epoch && get().byScene[sceneId]?.jobId === jobId;
}

/** Reads the real state of the job and applies it. */
async function sync(sceneId: string, jobId: string): Promise<void> {
  const e = epoch;
  try {
    const job = await StudioService.GetJob(jobId);
    if (!current(sceneId, jobId, e)) return;
    if (job.status === JobStatus.JobCompleted) {
      patch(sceneId, jobId, { status: "completed", facts: job.facts ?? [] });
      // The scene and chapter summaries changed: the Inspector reads them from the tree.
      void useTreeStore.getState().refresh();
    } else if (job.status === JobStatus.JobFailed || job.status === JobStatus.JobCanceled) {
      const raw = job.status === JobStatus.JobCanceled ? "canceled" : job.errorCode;
      fail(sceneId, jobId, toAppError({ cause: { code: raw, message: raw } }).code);
    }
  } catch (err) {
    if (!current(sceneId, jobId, e)) return;
    fail(sceneId, jobId, toAppError(err).code);
  }
}

function fail(sceneId: string, jobId: string, code: ErrorCode) {
  patch(sceneId, jobId, { status: "failed", errorCode: code, error: messageForCode(code) });
}

export const useSummaryStore = create<SummaryState>()(() => ({
  byScene: {},

  track: (sceneId, jobId) => {
    useSummaryStore.setState((s) => ({
      byScene: {
        ...s.byScene,
        [sceneId]: { jobId, status: "running", facts: [], error: null, errorCode: null },
      },
    }));
    void sync(sceneId, jobId);
  },

  clear: (sceneId) =>
    useSummaryStore.setState((s) => {
      if (!(sceneId in s.byScene)) return s;
      const rest = { ...s.byScene };
      delete rest[sceneId];
      return { byScene: rest };
    }),

  reset: () => {
    epoch++;
    useSummaryStore.setState({ byScene: {} });
  },
}));

/**
 * Subscribes (once per workspace) to the events of the Summarizer jobs; returns
 * the unsubscribe function. Events of any other job are dropped.
 */
export function startSummaryListeners(): () => void {
  const offs = [
    onEvent(EVENTS.pipelineStage, (ev) => {
      if (ev.stage === "completed" && get().byScene[ev.sceneId]?.jobId === ev.jobId) {
        void sync(ev.sceneId, ev.jobId);
      }
    }),
    onEvent(EVENTS.pipelineError, (ev) => {
      if (get().byScene[ev.sceneId]?.jobId === ev.jobId) void sync(ev.sceneId, ev.jobId);
    }),
  ];
  return () => offs.forEach((off) => off());
}
