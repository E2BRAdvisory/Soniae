import type { SceneJob } from "../../stores/pipelineStore";

/** Rough size of a token in characters, for a provider-independent estimate. */
export const CHARS_PER_TOKEN = 3.5;

export function estimateTokens(chars: number): number {
  return Math.round(chars / CHARS_PER_TOKEN);
}

/** Estimated tokens per second since the first chunk; null while it is unknown. */
export function tokensPerSecond(
  chars: number,
  firstChunkAt: number | null,
  now: number,
): number | null {
  if (firstChunkAt === null) return null;
  const seconds = (now - firstChunkAt) / 1000;
  if (seconds <= 0 || chars <= 0) return null;
  return chars / CHARS_PER_TOKEN / seconds;
}

/** Live or final throughput line shown next to the stage. */
export function throughputText(
  job: Pick<SceneJob, "status" | "firstChunkAt" | "finishedAt">,
  chars: number,
  now: number,
): string {
  if (job.firstChunkAt === null) return "";
  const end = job.status === "starting" || job.status === "running" ? now : (job.finishedAt ?? now);
  const rate = tokensPerSecond(chars, job.firstChunkAt, end);
  if (job.status === "completed") {
    const seconds = Math.max(0, (end - job.firstChunkAt) / 1000);
    return `≈ ${estimateTokens(chars)} token in ${seconds.toFixed(1).replace(".", ",")} s${
      rate ? ` (≈ ${Math.round(rate)} token/s)` : ""
    }`;
  }
  return rate ? `≈ ${Math.round(rate)} token/s` : "";
}

/**
 * Stage of the job in Italian. With a Reviewer the iteration shows: «Revisione 1/3»
 * (Auto-Refine, the cap is known: the first draft plus the refine passes), «Revisione 2»,
 * «Riscrittura 2» (the refine pass n).
 */
export function stageLabel(
  job: Pick<SceneJob, "status" | "stage"> & {
    partial?: boolean;
    iteration?: number;
    maxLoops?: number | null;
  },
): string {
  switch (job.status) {
    case "starting":
      return "Avvio della generazione";
    case "canceled":
      return "Interrotto";
    case "failed":
      return "Non riuscito";
    case "completed":
      return job.partial ? "Parziale" : "Completato";
    default:
  }
  switch (job.stage) {
    case "assembling":
      return "Preparazione del contesto";
    case "writing":
      return "Scrittura";
    case "reviewing": {
      const n = (job.iteration ?? 0) + 1;
      if (job.maxLoops != null) return `Revisione ${n}/${job.maxLoops + 1}`;
      return n > 1 ? `Revisione ${n}` : "Revisione";
    }
    case "refining": {
      const n = job.iteration ?? 1;
      return job.maxLoops != null ? `Riscrittura ${n}/${job.maxLoops}` : `Riscrittura ${n}`;
    }
    case "completed":
      return "Completato";
    default:
      return "Avvio della generazione";
  }
}
