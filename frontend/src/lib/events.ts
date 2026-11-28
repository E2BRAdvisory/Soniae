/**
 * Push events from Go to React (TR-04). Names and payload types come from the
 * generated bindings (internal/services/events.go), so the two sides cannot
 * drift apart.
 */
import { Events } from "@wailsio/runtime";
import {
  SoniaePipelineError,
  SoniaePipelineStage,
  SoniaeReviewerReport,
  SoniaeWriterChunk,
} from "../bindings/events";

export const EVENTS = {
  pipelineStage: SoniaePipelineStage,
  writerChunk: SoniaeWriterChunk,
  reviewerReport: SoniaeReviewerReport,
  pipelineError: SoniaePipelineError,
} as const;

export type SoniaeEventName = (typeof EVENTS)[keyof typeof EVENTS];

export type {
  PipelineErrorEvent,
  PipelineStageEvent,
  ReviewerReportEvent,
  WriterChunkEvent,
} from "../bindings/github.com/efremropelato/soniae/internal/services";

/**
 * Subscribes to a Soniae event with a typed payload and returns the
 * unsubscribe function (use it as a useEffect cleanup).
 */
export function onEvent<E extends SoniaeEventName>(
  name: E,
  handler: (data: Events.CustomEvents[E]) => void,
): () => void {
  return Events.On(name, (event) => handler(event.data));
}
