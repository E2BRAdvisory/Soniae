/**
 * AI generation per scene (FR-03.2, ADR 0003, ADR 0007): «Genera», the live
 * proposal, Stop, accept and discard.
 *
 * Rules:
 *  - one entry per scene in `byScene`; no entry means idle. Jobs of other scenes
 *    keep running while the author works elsewhere (Navigator badges);
 *  - the three pipeline events are subscribed once (startPipelineListeners) and
 *    filtered by sceneId and jobId. Events can arrive BEFORE RunScenePipeline
 *    returns the jobId: they are buffered per scene and reconciled when it is
 *    known; events of any other job are dropped;
 *  - chunk deltas (batched every 25 ms by Go) accumulate in module variables and
 *    reach the store at most once per animation frame, so React never renders
 *    per batch; the editor of the author does not subscribe to this text;
 *  - the draft of the open scene is locked (read-only editor, autosave
 *    suspended) while the job runs and while its proposal awaits a decision;
 *  - the partial text of a failed or canceled job is discarded by the backend,
 *    so it is not shown either; at completion the text of the saved revision
 *    (GetRevision) replaces the accumulated one;
 *  - everything is dropped when the project changes (reset), and late answers of
 *    the previous project are ignored through `epoch`.
 */
import { create } from "zustand";
import { JobStatus, PipelineMode, ProjectService, StudioService } from "../lib/backend";
import { ERROR_CODES, errorCode, messageForCode, toAppError, type ErrorCode } from "../lib/errors";
import {
  EVENTS,
  onEvent,
  type PipelineErrorEvent,
  type PipelineStageEvent,
  type WriterChunkEvent,
} from "../lib/events";
import { useSceneStore } from "./sceneStore";

/** UI state of a job (`idle` is the absence of an entry). */
export type JobUiStatus = "idle" | "starting" | "running" | "completed" | "failed" | "canceled";

export const STAGES = {
  assembling: "assembling",
  writing: "writing",
  completed: "completed",
} as const;

export interface JobError {
  code: ErrorCode;
  /** Raw message from Go, for diagnostics only. */
  message: string;
}

export interface SceneJob {
  jobId: string | null;
  status: Exclude<JobUiStatus, "idle">;
  stage: string;
  /** Text of the proposal: streamed while running, authoritative (GetRevision) once completed. */
  proposal: string;
  reasoning: string;
  /** Epoch ms of the click on «Genera». */
  startedAt: number;
  /** Epoch ms of the first chunk (token/s base). */
  firstChunkAt: number | null;
  finishedAt: number | null;
  error: JobError | null;
  snapshotRevisionId: string;
  revisionId: string;
  model: string;
  truncated: boolean;
  /** Stop was clicked: waiting for the backend to confirm. */
  stopping: boolean;
  cancelRequested: boolean;
  accepting: boolean;
  /** AcceptMerge answered stale_base: the proposal stays visible but cannot be accepted. */
  staleBase: boolean;
  /** Last failure of an action (accept, stop): Italian message. */
  actionError: string | null;
}

export type PipelineStateSnapshot = PipelineState;

interface PipelineState {
  byScene: Record<string, SceneJob>;
  /** Why «Genera» did not start (empty beat, draft not saved...). */
  startNotice: { sceneId: string; text: string } | null;

  /** Starts a Writer job on the open scene. Resolves true when the job was started. */
  generate: () => Promise<boolean>;
  /** Stop Generation: CancelJob; the UI follows the real state of the job. */
  stop: (sceneId: string) => Promise<void>;
  /** Accepts the whole proposal (AcceptMerge on the snapshot taken at the start). */
  accept: (sceneId: string) => Promise<void>;
  /** Back to the draft: the AI revision stays in the history. */
  discard: (sceneId: string) => void;
  clearStartNotice: () => void;
  /** Drops every job (project changed or closed). */
  reset: () => void;
}

type Buffered =
  | { kind: "stage"; ev: PipelineStageEvent }
  | { kind: "chunk"; ev: WriterChunkEvent }
  | { kind: "error"; ev: PipelineErrorEvent };

// Non-reactive state.
/** Bumped by reset(): answers started in a previous project are ignored. */
let epoch = 0;
const buffers = new Map<string, Buffered[]>();
const acc = new Map<string, { proposal: string; reasoning: string }>();
const dirty = new Set<string>();
const launching = new Set<string>();
let frame: { cancel: () => void } | null = null;

export const BEAT_MISSING_TEXT =
  "Scrivi prima il beat nell'Inspector: dice al Writer cosa deve accadere nella scena.";
export const STALE_BASE_TEXT =
  "La bozza è cambiata dopo l'avvio della generazione: l'ho ricaricata dal progetto. La proposta resta visibile e puoi copiarla, ma non si può più accettare in blocco.";
export const CANCELED_TEXT = "Generazione interrotta: nessuna proposta salvata.";

function isActive(j: SceneJob | undefined): boolean {
  return !!j && (j.status === "starting" || j.status === "running");
}

function codeOf(value: string): ErrorCode {
  return (ERROR_CODES as readonly string[]).includes(value) ? (value as ErrorCode) : "internal";
}

/** requestAnimationFrame with a timer fallback (hidden or headless webviews). */
function nextFrame(cb: () => void): { cancel: () => void } {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(cb);
    return { cancel: () => cancelAnimationFrame(id) };
  }
  const id = setTimeout(cb, 16);
  return { cancel: () => clearTimeout(id) };
}

const get = () => usePipelineStore.getState();
const set = (
  p: Partial<PipelineState> | ((s: PipelineState) => Partial<PipelineState> | PipelineState),
) => usePipelineStore.setState(p as never);

function patch(sceneId: string, p: Partial<SceneJob>) {
  set((s) =>
    s.byScene[sceneId]
      ? { byScene: { ...s.byScene, [sceneId]: { ...s.byScene[sceneId], ...p } } }
      : s,
  );
}

function removeEntry(sceneId: string) {
  forget(sceneId);
  set((s) => {
    const rest = { ...s.byScene };
    delete rest[sceneId];
    return { byScene: rest };
  });
}

/** Copies the accumulated text into the store: at most once per animation frame. */
function flushFrame() {
  frame = null;
  if (dirty.size === 0) return;
  const ids = [...dirty];
  dirty.clear();
  set((s) => {
    let next: Record<string, SceneJob> | null = null;
    for (const id of ids) {
      const j = s.byScene[id];
      const a = acc.get(id);
      if (!j || !a || !isActive(j)) continue;
      if (j.proposal === a.proposal && j.reasoning === a.reasoning) continue;
      next ??= { ...s.byScene };
      next[id] = { ...j, proposal: a.proposal, reasoning: a.reasoning };
    }
    return next ? { byScene: next } : s;
  });
}

function flushNow() {
  frame?.cancel();
  flushFrame();
}

function scheduleFrame() {
  frame ??= nextFrame(flushFrame);
}

function forget(sceneId: string) {
  acc.delete(sceneId);
  dirty.delete(sceneId);
  buffers.delete(sceneId);
}

function fail(sceneId: string, code: ErrorCode, message: string) {
  flushNow();
  forget(sceneId);
  patch(sceneId, {
    status: "failed",
    error: { code, message },
    proposal: "",
    reasoning: "",
    stopping: false,
    finishedAt: Date.now(),
  });
}

function markCanceled(sceneId: string) {
  flushNow();
  forget(sceneId);
  patch(sceneId, {
    status: "canceled",
    proposal: "",
    reasoning: "",
    stopping: false,
    finishedAt: Date.now(),
  });
}

/** The entry is still the running job `jobId` of this project. */
function live(sceneId: string, jobId: string, e: number): boolean {
  const j = get().byScene[sceneId];
  return e === epoch && !!j && j.jobId === jobId && isActive(j);
}

/**
 * Reads the real state of a job (GetJob) and applies it: completion (the text
 * of the saved revision replaces the accumulated one), failure, cancellation.
 */
async function syncJob(sceneId: string, jobId: string): Promise<void> {
  const e = epoch;
  try {
    const job = await StudioService.GetJob(jobId);
    if (!live(sceneId, jobId, e)) return;
    if (job.status === JobStatus.JobCanceled) {
      markCanceled(sceneId);
    } else if (job.status === JobStatus.JobFailed) {
      const code = codeOf(job.errorCode);
      if (code === "canceled") markCanceled(sceneId);
      else fail(sceneId, code, job.errorCode);
    } else if (job.status === JobStatus.JobCompleted) {
      if (!job.revisionId) {
        fail(sceneId, "empty_response", "job completed without a revision");
        return;
      }
      const rev = await ProjectService.GetRevision(job.revisionId);
      if (!live(sceneId, jobId, e)) return;
      flushNow();
      forget(sceneId);
      patch(sceneId, {
        status: "completed",
        stage: STAGES.completed,
        proposal: rev.contentMd,
        revisionId: job.revisionId,
        snapshotRevisionId: job.snapshotRevisionId,
        truncated: job.truncated,
        model: job.model || rev.modelUsed,
        stopping: false,
        finishedAt: Date.now(),
      });
    }
  } catch (err) {
    if (!live(sceneId, jobId, e)) return;
    const a = toAppError(err);
    fail(sceneId, a.code, a.message);
  }
}

/** Applies an event of the current job of the scene (the jobId was checked). */
function dispatch(b: Buffered) {
  const sceneId = b.ev.sceneId;
  const jobId = b.ev.jobId;
  const j = get().byScene[sceneId];
  if (!j || j.jobId !== jobId || !isActive(j)) return;
  if (b.kind === "chunk") {
    const delta = b.ev.delta ?? "";
    const reasoning = b.ev.reasoningDelta ?? "";
    if (!delta && !reasoning) return;
    const a = acc.get(sceneId) ?? { proposal: j.proposal, reasoning: j.reasoning };
    a.proposal += delta;
    a.reasoning += reasoning;
    acc.set(sceneId, a);
    dirty.add(sceneId);
    if (j.firstChunkAt === null) patch(sceneId, { firstChunkAt: Date.now() });
    scheduleFrame();
  } else if (b.kind === "stage") {
    patch(sceneId, { stage: b.ev.stage });
    if (b.ev.stage === STAGES.completed) void syncJob(sceneId, jobId);
  } else if (b.ev.code === "canceled") {
    markCanceled(sceneId);
  } else {
    fail(sceneId, codeOf(b.ev.code), b.ev.message);
  }
}

/** Routes an event: buffers it while the jobId is unknown, drops other jobs. */
function route(b: Buffered) {
  const j = get().byScene[b.ev.sceneId];
  if (!j) return;
  if (j.jobId === null) {
    if (j.status !== "starting") return;
    const list = buffers.get(b.ev.sceneId) ?? [];
    list.push(b);
    buffers.set(b.ev.sceneId, list);
    return;
  }
  if (j.jobId !== b.ev.jobId) return;
  dispatch(b);
}

/** Failures the author fixes in the Model Matrix (another window). */
const CONFIG_ERROR_CODES: ReadonlySet<ErrorCode> = new Set([
  "role_not_configured",
  "auth",
  "keyring_unavailable",
  "unsupported_kind",
]);

/**
 * soniae:config:changed: a failed job whose cause was the configuration is
 * dropped, so the stale «configura la Model Matrix» alert goes away and
 * «Genera» is available again. Other jobs are untouched.
 */
function dropConfigErrors(): void {
  for (const [sceneId, j] of Object.entries(get().byScene)) {
    if (j.status === "failed" && j.error && CONFIG_ERROR_CODES.has(j.error.code)) {
      removeEntry(sceneId);
    }
  }
}

/**
 * Subscribes (once) to the pipeline events; returns the unsubscribe function.
 * Mounted by the Main Studio workspace, which is rebuilt for every project.
 */
export function startPipelineListeners(): () => void {
  const offs = [
    onEvent(EVENTS.configChanged, dropConfigErrors),
    onEvent(EVENTS.pipelineStage, (ev) => route({ kind: "stage", ev })),
    onEvent(EVENTS.writerChunk, (ev) => route({ kind: "chunk", ev })),
    onEvent(EVENTS.pipelineError, (ev) => route({ kind: "error", ev })),
  ];
  return () => offs.forEach((off) => off());
}

function toUserText(err: unknown): string {
  const a = toAppError(err);
  return messageForCode(a.code, a.retryAfterSeconds);
}

export const usePipelineStore = create<PipelineState>()(() => ({
  byScene: {},
  startNotice: null,

  generate: async () => {
    const scene = useSceneStore.getState();
    const sceneId = scene.sceneId;
    if (!sceneId || scene.loadStatus !== "ready") return false;
    if (isActive(get().byScene[sceneId]) || launching.has(sceneId)) return false;
    const refuse = (text: string) => {
      set({ startNotice: { sceneId, text } });
      return false;
    };
    if (scene.beatEmpty) return refuse(BEAT_MISSING_TEXT);
    if (scene.conflict) {
      return refuse("Risolvi prima il conflitto della bozza: la generazione non è partita.");
    }
    const e = epoch;
    launching.add(sceneId);
    try {
      set({ startNotice: null });
      // Draft and beat must be in the project before the backend snapshots them.
      const saved = await useSceneStore.getState().flush();
      if (e !== epoch || useSceneStore.getState().sceneId !== sceneId) return false;
      if (!saved) {
        return refuse(
          "Salvataggio della bozza non riuscito: la generazione non è partita per non perdere testo.",
        );
      }
      if ((useSceneStore.getState().node?.beatPrompt ?? "").trim() === "") {
        return refuse(BEAT_MISSING_TEXT);
      }
      forget(sceneId);
      set((s) => ({
        byScene: {
          ...s.byScene,
          [sceneId]: {
            jobId: null,
            status: "starting",
            stage: "",
            proposal: "",
            reasoning: "",
            startedAt: Date.now(),
            firstChunkAt: null,
            finishedAt: null,
            error: null,
            snapshotRevisionId: "",
            revisionId: "",
            model: "",
            truncated: false,
            stopping: false,
            cancelRequested: false,
            accepting: false,
            staleBase: false,
            actionError: null,
          },
        },
      }));
      let jobId: string;
      try {
        jobId = await StudioService.RunScenePipeline(sceneId, PipelineMode.ModeWriter);
      } catch (err) {
        if (e !== epoch) return false;
        const a = toAppError(err);
        fail(sceneId, a.code, a.message);
        return false;
      }
      if (e !== epoch) return false;
      patch(sceneId, { jobId, status: "running" });
      // Events that arrived before the jobId was known.
      const early = buffers.get(sceneId) ?? [];
      buffers.delete(sceneId);
      for (const b of early) if (b.ev.jobId === jobId) dispatch(b);
      if (live(sceneId, jobId, e) && get().byScene[sceneId].cancelRequested) {
        patch(sceneId, { stopping: false });
        void get().stop(sceneId);
      }
      return true;
    } finally {
      launching.delete(sceneId);
    }
  },

  stop: async (sceneId) => {
    const j = get().byScene[sceneId];
    if (!j || !isActive(j) || j.stopping) return;
    if (!j.jobId) {
      // The jobId is not known yet: cancel as soon as it arrives.
      patch(sceneId, { cancelRequested: true, stopping: true });
      return;
    }
    const jobId = j.jobId;
    const e = epoch;
    patch(sceneId, { stopping: true, cancelRequested: false, actionError: null });
    try {
      await StudioService.CancelJob(jobId);
    } catch (err) {
      if (e !== epoch) return;
      patch(sceneId, { stopping: false, actionError: toUserText(err) });
      return;
    }
    // The error event (code canceled) normally says it; GetJob confirms the real state.
    await syncJob(sceneId, jobId);
  },

  accept: async (sceneId) => {
    const j = get().byScene[sceneId];
    if (!j || j.status !== "completed" || j.accepting || j.staleBase) return;
    if (!j.snapshotRevisionId || !j.proposal) return;
    const e = epoch;
    patch(sceneId, { accepting: true, actionError: null });
    try {
      // Lazy: canonicalize pulls Milkdown in.
      const { canonicalize } = await import("../lib/canonicalize");
      const md = await canonicalize(j.proposal);
      const res = await StudioService.AcceptMerge(sceneId, j.snapshotRevisionId, md);
      if (e !== epoch) return;
      removeEntry(sceneId);
      const scene = useSceneStore.getState();
      if (scene.sceneId === sceneId) {
        scene.applyAcceptedDraft(res.draft, res.revision.id);
        scene.announce("success", "Proposta accettata: la bozza è aggiornata.");
      }
    } catch (err) {
      if (e !== epoch) return;
      if (errorCode(err) === "stale_base") {
        patch(sceneId, { accepting: false, staleBase: true, actionError: STALE_BASE_TEXT });
        // Show the draft as it is now in the project; the proposal stays on screen.
        if (useSceneStore.getState().sceneId === sceneId) {
          void useSceneStore.getState().reloadScene();
        }
      } else {
        patch(sceneId, { accepting: false, actionError: toUserText(err) });
      }
    }
  },

  discard: (sceneId) => {
    const j = get().byScene[sceneId];
    if (!j || isActive(j)) return;
    removeEntry(sceneId);
  },

  clearStartNotice: () => set({ startNotice: null }),

  reset: () => {
    epoch++;
    frame?.cancel();
    frame = null;
    buffers.clear();
    acc.clear();
    dirty.clear();
    launching.clear();
    set({ byScene: {}, startNotice: null });
  },
}));

/** True while the draft of the scene belongs to the AI: job running or proposal pending. */
export function isDraftLocked(job: SceneJob | undefined): boolean {
  return !!job && (isActive(job) || (job.status === "completed" && !job.staleBase));
}

// The draft of the open scene follows the job of that scene.
function syncLock() {
  const sceneId = useSceneStore.getState().sceneId;
  const want = sceneId ? isDraftLocked(get().byScene[sceneId]) : false;
  useSceneStore.getState().setLocked(want);
}
usePipelineStore.subscribe(syncLock);
useSceneStore.subscribe(syncLock);
