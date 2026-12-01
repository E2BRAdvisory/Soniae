/**
 * Push events from Go to React (TR-04). Names and payload types come from the
 * generated bindings (internal/services/events.go), so the two sides cannot
 * drift apart. This is the only module that names `soniae:*` events.
 */
import { Events } from "@wailsio/runtime";
import {
  SoniaeAppFlush,
  SoniaeConfigChanged,
  SoniaeMenu,
  SoniaePipelineError,
  SoniaePipelineStage,
  SoniaeProjectChanged,
  SoniaeReviewerReport,
  SoniaeUiPrefs,
  SoniaeUsage,
  SoniaeWriterChunk,
} from "../bindings/events";

export const EVENTS = {
  pipelineStage: SoniaePipelineStage,
  writerChunk: SoniaeWriterChunk,
  reviewerReport: SoniaeReviewerReport,
  pipelineError: SoniaePipelineError,
  appFlush: SoniaeAppFlush,
  menu: SoniaeMenu,
  configChanged: SoniaeConfigChanged,
  projectChanged: SoniaeProjectChanged,
  uiPrefs: SoniaeUiPrefs,
  usage: SoniaeUsage,
} as const;

export type SoniaeEventName = (typeof EVENTS)[keyof typeof EVENTS];

export type {
  AppFlushEvent,
  ConfigChangedEvent,
  MenuEvent,
  PipelineErrorEvent,
  PipelineStageEvent,
  ProjectChangedEvent,
  ReviewerReportEvent,
  UIPrefsChangedEvent,
  UsageEvent,
  WriterChunkEvent,
} from "../bindings/github.com/efremropelato/soniae/internal/services";

/**
 * Actions carried by `soniae:menu` (MenuEvent.action). The Go constants
 * (Menu*) are not exported to the bindings, so they are mirrored here; keep
 * them in sync with internal/services/events.go.
 */
export const MENU_ACTIONS = {
  newProject: "new_project",
  openProject: "open_project",
  closeProject: "close_project",
  saveVersion: "save_version",
  toggleFocus: "toggle_focus",
  search: "search",
  toggleNavigator: "toggle_navigator",
  toggleInspector: "toggle_inspector",
  shortcuts: "shortcuts",
} as const;

export type MenuAction = (typeof MENU_ACTIONS)[keyof typeof MENU_ACTIONS];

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
