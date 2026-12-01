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
 *  - the partial text of a canceled (or mid-stream failed) job is saved by the backend
 *    as an inactive revision and flagged JobInfo.partial (ADR 0015): the entry becomes
 *    a proposal with `partial` set (GetRevision), accepted or discarded like a complete
 *    one. The streamed text is dropped when the job ends: only the saved revision counts.
 *    At completion the text of the saved revision (GetRevision) replaces the accumulated one;
 *  - «Genera» locks the editor in the very click (before the flush), after reading
 *    what the editor holds (Milkdown reports with a debounce): characters typed
 *    right after the click can neither be lost nor erased by the accepted text;
 *  - the proposal is shown and accepted with paragraph breaks repaired
 *    (lib/paragraphs): models that separate paragraphs with a single newline would
 *    otherwise lose them;
 *  - after a WebView reload restore() rebuilds the entries from ListJobs (see there);
 *  - everything is dropped when the project changes (reset), and late answers of
 *    the previous project are ignored through `epoch`.
 */
import { create } from "zustand";
import {
  JobStatus,
  PipelineMode,
  ProjectService,
  StudioService,
  type JobInfo,
  type TreeNode,
} from "../lib/backend";
import { ERROR_CODES, errorCode, messageForCode, toAppError, type ErrorCode } from "../lib/errors";
import {
  EVENTS,
  onEvent,
  type PipelineErrorEvent,
  type PipelineStageEvent,
  type ReviewerReportEvent,
  type WriterChunkEvent,
} from "../lib/events";
import { splitSingleNewlines } from "../lib/paragraphs";
import { useReviewerStore } from "./reviewerStore";
import { useSceneStore } from "./sceneStore";
import { useTreeStore } from "./treeStore";

/** UI state of a job (`idle` is the absence of an entry). */
export type JobUiStatus = "idle" | "starting" | "running" | "completed" | "failed" | "canceled";

export const STAGES = {
  assembling: "assembling",
  writing: "writing",
  reviewing: "reviewing",
  refining: "refining",
  completed: "completed",
} as const;

export interface JobError {
  code: ErrorCode;
  /** Raw message from Go, for diagnostics only. */
  message: string;
}

export interface SceneJob {
  jobId: string | null;
  /** What the job runs: Writer only, Write + Review or Auto-Refine. */
  mode: PipelineMode;
  /** Auto-Refine iteration reached (0 = first draft), from the stage events. */
  iteration: number;
  /** Refine cap of the project (Auto-Refine only), for the «Revisione 1/3» label. */
  maxLoops: number | null;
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
  /** The proposal is the partial text of a canceled or failed job (ADR 0015). */
  partial: boolean;
  /** Stop was clicked: waiting for the backend to confirm. */
  stopping: boolean;
  cancelRequested: boolean;
  accepting: boolean;
  /** AcceptMerge answered stale_base: the proposal stays visible but cannot be accepted. */
  staleBase: boolean;
  /** Last failure of an action (accept, stop): Italian message. */
  actionError: string | null;
  /** The editor holds text that is not saved: accepting needs the author's confirmation. */
  confirmOverwrite: boolean;
  /** Merged text (block selection of the diff) waiting for that confirmation. */
  pendingMerged: string | null;
}

function makeJob(over: Partial<SceneJob> = {}): SceneJob {
  return {
    jobId: null,
    mode: PipelineMode.ModeWriter,
    iteration: 0,
    maxLoops: null,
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
    partial: false,
    stopping: false,
    cancelRequested: false,
    accepting: false,
    staleBase: false,
    actionError: null,
    confirmOverwrite: false,
    pendingMerged: null,
    ...over,
  };
}

export type PipelineStateSnapshot = PipelineState;

interface PipelineState {
  byScene: Record<string, SceneJob>;
  /** Why «Genera» did not start (empty beat, draft not saved...). */
  startNotice: { sceneId: string; text: string } | null;

  /**
   * Starts a job on the open scene: Writer only by default, Write + Review or
   * Auto-Refine with `mode`. Resolves true when the job was started.
   */
  generate: (mode?: PipelineMode) => Promise<boolean>;
  /** Stop Generation: CancelJob; the UI follows the real state of the job. */
  stop: (sceneId: string) => Promise<void>;
  /**
   * Accepts the proposal (AcceptMerge on the snapshot taken at the start): the whole of it,
   * or the text the author merged from the diff blocks (`merged`, same path and same
   * guards). When the editor holds unsaved text it asks first (confirmOverwrite); call
   * again with overwriteLocal to go on (the pending merged text is kept for that).
   */
  accept: (sceneId: string, opts?: { overwriteLocal?: boolean; merged?: string }) => Promise<void>;
  /** The author declined to replace the unsaved editor text. */
  cancelOverwrite: (sceneId: string) => void;
  /**
   * Rebuilds the entries after a WebView reload (the backend keeps the jobs):
   *  - a running job comes back as running (the chunks already streamed are not
   *    replayed: the text shown is what arrives from now on, replaced by the saved
   *    revision at completion), and its scene is locked when opened;
   *  - a completed job comes back as a proposal only while its snapshot is still the
   *    active revision of the scene (not yet accepted); a proposal the author had
   *    discarded cannot be told apart, so it comes back too (the revision stays in
   *    the history; «Scarta» removes it again);
   *  - a canceled or failed job comes back only when it left a partial revision (same
   *    rule as completed ones); without it nothing is left to decide.
   * Never throws.
   */
  restore: () => Promise<void>;
  /** Back to the draft: the AI revision stays in the history. */
  discard: (sceneId: string) => void;
  clearStartNotice: () => void;
  /** Drops every job (project changed or closed). */
  reset: () => void;
}

type Buffered =
  | { kind: "stage"; ev: PipelineStageEvent }
  | { kind: "chunk"; ev: WriterChunkEvent }
  | { kind: "report"; ev: ReviewerReportEvent }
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
export const CANCELED_TEXT = "Generazione interrotta: il modello non aveva ancora scritto niente.";
export const PARTIAL_TEXT =
  "Generazione interrotta: questa è la proposta parziale, il testo si ferma dove il modello era arrivato. Puoi accettarla o scartarla; resta comunque nella cronologia delle revisioni.";
export const REVIEW_CANCELED_TEXT =
  "Revisione interrotta: il testo del Writer è completo e puoi accettarlo, ma non è stato valutato.";
export const PARTIAL_READ_FAILED_TEXT =
  "Generazione interrotta. Non sono riuscito a leggere il testo parziale: se il modello ne aveva scritto, lo trovi nella cronologia delle revisioni.";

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

/**
 * Scenes whose canceled or failed job may still turn into a partial proposal (the job
 * and revision reads are in flight): the draft stays locked meanwhile, so the author
 * cannot type text that the proposal would then lock out or put in conflict.
 */
const resolvingPartial = new Set<string>();

/**
 * A job that did not complete but left a revision: the partial text of a stream that
 * stopped (ADR 0015), or the complete Writer text of a job that was canceled or failed
 * while the Reviewer ran (review_invalid_json). Either way the author decides on it.
 */
function keepsRevision(info: JobInfo): boolean {
  return (
    !!info.revisionId &&
    (info.status === JobStatus.JobCanceled || info.status === JobStatus.JobFailed)
  );
}

function mayHavePartial(info?: JobInfo): boolean {
  return !info || keepsRevision(info);
}

function fail(sceneId: string, code: ErrorCode, message: string, info?: JobInfo) {
  const jobId = get().byScene[sceneId]?.jobId ?? null;
  if (jobId && mayHavePartial(info)) resolvingPartial.add(sceneId);
  flushNow();
  forget(sceneId);
  useSceneStore.getState().bumpRevisions(sceneId);
  patch(sceneId, {
    status: "failed",
    error: { code, message },
    proposal: "",
    reasoning: "",
    stopping: false,
    finishedAt: Date.now(),
  });
  // A stream that broke after some text may have left a partial revision.
  if (jobId) void showPartial(sceneId, jobId, "failed", info);
}

function markCanceled(sceneId: string, info?: JobInfo) {
  const jobId = get().byScene[sceneId]?.jobId ?? null;
  if (jobId && mayHavePartial(info)) resolvingPartial.add(sceneId);
  flushNow();
  forget(sceneId);
  useSceneStore.getState().bumpRevisions(sceneId);
  patch(sceneId, {
    status: "canceled",
    proposal: "",
    reasoning: "",
    stopping: false,
    finishedAt: Date.now(),
  });
  if (jobId) void showPartial(sceneId, jobId, "canceled", info);
}

/**
 * The job ended canceled or failed: when the backend kept its partial text (JobInfo.partial
 * and a revisionId) the entry becomes a proposal the author can accept or discard.
 * `info` is the job when the caller already read it. A failed read is told for a canceled
 * job (the notice would otherwise claim that nothing was written); a failed job already
 * shows its own error.
 */
async function showPartial(
  sceneId: string,
  jobId: string,
  from: "canceled" | "failed",
  info?: JobInfo,
): Promise<void> {
  try {
    await resolvePartial(sceneId, jobId, from, info);
  } finally {
    if (resolvingPartial.delete(sceneId)) syncLock();
  }
}

async function resolvePartial(
  sceneId: string,
  jobId: string,
  from: "canceled" | "failed",
  info?: JobInfo,
): Promise<void> {
  const e = epoch;
  const current = () => {
    const j = get().byScene[sceneId];
    return e === epoch && j && j.jobId === jobId && j.status === from ? j : null;
  };
  try {
    const job = info ?? (await StudioService.GetJob(jobId));
    if (!current()) return;
    if (!keepsRevision(job)) return;
    const rev = await ProjectService.GetRevision(job.revisionId);
    const j = current();
    if (!j) return;
    patch(sceneId, {
      status: "completed",
      stage: STAGES.completed,
      proposal: splitSingleNewlines(rev.contentMd),
      revisionId: job.revisionId,
      snapshotRevisionId: job.snapshotRevisionId,
      model: job.model || rev.modelUsed || j.model,
      truncated: false,
      partial: job.partial,
      actionError: !job.partial && from === "canceled" ? REVIEW_CANCELED_TEXT : null,
    });
    useSceneStore.getState().bumpRevisions(sceneId);
  } catch {
    if (current() && from === "canceled") patch(sceneId, { actionError: PARTIAL_READ_FAILED_TEXT });
  }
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
      markCanceled(sceneId, job);
    } else if (job.status === JobStatus.JobFailed) {
      const code = codeOf(job.errorCode);
      if (code === "canceled") markCanceled(sceneId, job);
      else fail(sceneId, code, job.errorCode, job);
    } else if (job.status === JobStatus.JobCompleted) {
      if (!job.revisionId) {
        fail(sceneId, "empty_response", "job completed without a revision");
        return;
      }
      const rev = await ProjectService.GetRevision(job.revisionId);
      if (!live(sceneId, jobId, e)) return;
      flushNow();
      forget(sceneId);
      useSceneStore.getState().bumpRevisions(sceneId);
      // The stored reports are authoritative over the live ones.
      if (job.mode !== PipelineMode.ModeWriter) void useReviewerStore.getState().refresh(sceneId);
      patch(sceneId, {
        status: "completed",
        stage: STAGES.completed,
        iteration: job.iteration,
        proposal: splitSingleNewlines(rev.contentMd),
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
  if (b.kind === "report") {
    useReviewerStore.getState().applyReport(b.ev);
    return;
  }
  if (b.kind === "chunk") {
    // The Reviewer answers in JSON, not in the stream: only the Writer passes write the proposal.
    if (j.stage === STAGES.reviewing) return;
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
    patch(sceneId, { stage: b.ev.stage, iteration: b.ev.iteration ?? 0 });
    if (b.ev.stage === STAGES.refining) {
      // A refine pass rewrites the text: its chunks are the new proposal (the previous
      // pass stays in the history), so the buffer starts again.
      acc.set(sceneId, { proposal: "", reasoning: "" });
      dirty.add(sceneId);
      patch(sceneId, { firstChunkAt: null });
      scheduleFrame();
    }
    // The snapshot of the human text is taken before writing: the Inspector list gains it.
    if (b.ev.stage === STAGES.writing) useSceneStore.getState().bumpRevisions(sceneId);
    // The backend moves the status of the scene by itself (in_review, needs_revision: ADR 0015).
    if (
      b.ev.stage === STAGES.writing ||
      (b.ev.stage === STAGES.reviewing && b.ev.iteration === 0) ||
      b.ev.stage === STAGES.completed
    ) {
      void useTreeStore.getState().refresh();
    }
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
    onEvent(EVENTS.reviewerReport, (ev) => route({ kind: "report", ev })),
    onEvent(EVENTS.pipelineError, (ev) => route({ kind: "error", ev })),
  ];
  return () => offs.forEach((off) => off());
}

/** sceneId -> activeRevisionId of every node of the tree. */
function activeRevisions(tree: TreeNode[] | null): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const walk = (nodes: TreeNode[] | null) => {
    for (const n of nodes ?? []) {
      out.set(n.id, n.activeRevisionId);
      walk(n.children);
    }
  };
  walk(tree);
  return out;
}

function toUserText(err: unknown): string {
  const a = toAppError(err);
  return messageForCode(a.code, a.retryAfterSeconds);
}

export const usePipelineStore = create<PipelineState>()(() => ({
  byScene: {},
  startNotice: null,

  generate: async (mode = PipelineMode.ModeWriter) => {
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
    const previous = get().byScene[sceneId];
    try {
      set({ startNotice: null });
      // In the click, synchronously: take what the editor holds right now (Milkdown
      // reports changes with a 200 ms debounce), then lock the editor by putting the
      // job in place. Nothing typed from here on can be lost or erased by the result.
      scene.captureEditor();
      forget(sceneId);
      set((s) => ({ byScene: { ...s.byScene, [sceneId]: makeJob({ mode }) } }));
      /** The start was refused: back to what the scene showed before (unlocks the editor). */
      const back = () => {
        if (e !== epoch) return;
        if (previous) set((s) => ({ byScene: { ...s.byScene, [sceneId]: previous } }));
        else removeEntry(sceneId);
      };
      // Draft and beat must be in the project before the backend snapshots them.
      const saved = await useSceneStore.getState().flush();
      if (e !== epoch) return false;
      if (useSceneStore.getState().sceneId !== sceneId) {
        back();
        return false;
      }
      if (!saved) {
        back();
        return refuse(
          "Salvataggio della bozza non riuscito: la generazione non è partita per non perdere testo.",
        );
      }
      if ((useSceneStore.getState().node?.beatPrompt ?? "").trim() === "") {
        back();
        return refuse(BEAT_MISSING_TEXT);
      }
      let jobId: string;
      try {
        if (mode === PipelineMode.ModeAutoRefine) {
          // The cap shows as «Revisione 1/3»; without it the label is just the iteration.
          void ProjectService.GetProjectSettings()
            .then((st) => {
              if (e === epoch)
                patch(sceneId, { maxLoops: Math.min(Math.max(st.refineMaxLoops, 0), 3) });
            })
            .catch(() => undefined);
        }
        jobId = await StudioService.RunScenePipeline(sceneId, mode);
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

  accept: async (sceneId, opts) => {
    const j = get().byScene[sceneId];
    if (!j || j.status !== "completed" || j.accepting || j.staleBase) return;
    if (!j.snapshotRevisionId || !j.proposal) return;
    const e = epoch;
    // A selection made in the diff survives the «unsaved text» confirmation.
    const merged =
      opts?.merged ?? (opts?.overwriteLocal ? (j.pendingMerged ?? undefined) : undefined);
    // The accepted text replaces the editor: never over text the author has not saved.
    const scene = useSceneStore.getState();
    if (!opts?.overwriteLocal && scene.sceneId === sceneId && scene.hasUnsavedLocalText()) {
      patch(sceneId, {
        confirmOverwrite: true,
        pendingMerged: merged ?? null,
        actionError:
          "Nell'editor ci sono modifiche non salvate: accettando la proposta andrebbero perse.",
      });
      return;
    }
    patch(sceneId, {
      accepting: true,
      actionError: null,
      confirmOverwrite: false,
      pendingMerged: null,
    });
    try {
      // Lazy: canonicalize pulls Milkdown in.
      const { canonicalize } = await import("../lib/canonicalize");
      const md = await canonicalize(merged ?? splitSingleNewlines(j.proposal));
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

  cancelOverwrite: (sceneId) =>
    patch(sceneId, { confirmOverwrite: false, pendingMerged: null, actionError: null }),

  restore: async () => {
    const e = epoch;
    let jobs: JobInfo[];
    try {
      jobs = (await StudioService.ListJobs()) ?? [];
    } catch {
      return; // Nothing to restore; «Genera» still works.
    }
    if (e !== epoch) return;
    // Newest job of each scene (the list is newest first). The Summarizer jobs of ApproveScene
    // are not proposals: they never lock the draft nor open the proposal pane.
    const newest = new Map<string, JobInfo>();
    for (const j of jobs) {
      if (j.mode === PipelineMode.ModeSummarize) continue;
      if (!newest.has(j.sceneId)) newest.set(j.sceneId, j);
    }
    const running = [...newest.values()].filter((j) => j.status === JobStatus.JobRunning);
    // Completed jobs and the text left by canceled or failed ones (ADR 0015).
    const done = [...newest.values()].filter(
      (j) => j.revisionId !== "" && (j.status === JobStatus.JobCompleted || keepsRevision(j)),
    );

    const entries: Record<string, SceneJob> = {};
    for (const j of running) {
      entries[j.sceneId] = makeJob({
        jobId: j.jobId,
        mode: j.mode,
        iteration: j.iteration,
        status: "running",
        stage: j.stage,
        startedAt: Date.parse(j.startedAt) || Date.now(),
        snapshotRevisionId: j.snapshotRevisionId,
        model: j.model,
      });
    }
    if (done.length > 0) {
      let active: Map<string, string | null>;
      try {
        active = activeRevisions(await ProjectService.GetTree());
      } catch {
        active = new Map();
      }
      await Promise.all(
        done.map(async (j) => {
          // Accepted proposals moved the active revision on from the snapshot.
          if (!j.snapshotRevisionId || active.get(j.sceneId) !== j.snapshotRevisionId) return;
          try {
            const rev = await ProjectService.GetRevision(j.revisionId);
            const failedCode = j.status === JobStatus.JobFailed ? codeOf(j.errorCode) : null;
            entries[j.sceneId] = makeJob({
              jobId: j.jobId,
              mode: j.mode,
              iteration: j.iteration,
              status: "completed",
              partial: j.partial,
              error:
                failedCode && failedCode !== "canceled"
                  ? { code: failedCode, message: j.errorCode }
                  : null,
              stage: STAGES.completed,
              proposal: splitSingleNewlines(rev.contentMd),
              startedAt: Date.parse(j.startedAt) || Date.now(),
              finishedAt: Date.parse(j.finishedAt ?? "") || Date.now(),
              snapshotRevisionId: j.snapshotRevisionId,
              revisionId: j.revisionId,
              model: j.model || rev.modelUsed,
              truncated: j.truncated,
            });
          } catch {
            // The revision cannot be read: no proposal for this scene.
          }
        }),
      );
    }
    if (e !== epoch) return;
    set((s) => {
      const merged = { ...s.byScene };
      // Entries created meanwhile (a click on «Genera», events) win.
      for (const [id, entry] of Object.entries(entries)) merged[id] ??= entry;
      return { byScene: merged };
    });
    // A job that ended before the listeners were up never sends its last event.
    for (const j of running) void syncJob(j.sceneId, j.jobId);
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
    resolvingPartial.clear();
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
  const want = sceneId
    ? isDraftLocked(get().byScene[sceneId]) || resolvingPartial.has(sceneId)
    : false;
  useSceneStore.getState().setLocked(want);
}
usePipelineStore.subscribe(syncLock);
useSceneStore.subscribe(syncLock);
