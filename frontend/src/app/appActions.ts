/** Reactions to events that come from the native shell (menu, window close). */
import { AppService } from "../lib/backend";
import { MENU_ACTIONS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { useSearchStore } from "../stores/searchStore";
import { dirtyForms, useUnsavedStore } from "../stores/unsavedStore";
import { useUiStore } from "../stores/uiStore";
import { toggleFocusMode } from "./focusMode";

/** The backend waits 3 s for FlushDone; answer before that even if saving hangs. */
export const FLUSH_TIMEOUT_MS = 2500;

/** What a failed flush left unsaved on the open scene (Italian noun phrases). */
function sceneReasons(): string[] {
  const s = useSceneStore.getState();
  const reasons: string[] = [];
  if (s.conflict || s.saveStatus !== "saved") reasons.push("il testo della scena aperta");
  if (s.beatStatus !== "saved") reasons.push("il beat della scena");
  return reasons.length > 0 ? reasons : ["la scena aperta"];
}

/**
 * soniae:app:flush: save what is pending and answer FlushDone. saved=true only
 * when the draft, the beat and every form really are stored; otherwise (save
 * failed, still hanging at the deadline, a form with unsaved edits, an
 * unresolved conflict) saved=false: the backend keeps the window open and the
 * «Modifiche non salvate» dialog lets the author stay or quit anyway. The
 * author is never waited for: the backend gives the window only a few seconds.
 */
export async function handleAppFlush(token: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const reasons: string[] = [];
  try {
    const flushed = await Promise.race([
      useSceneStore
        .getState()
        .flush()
        .catch(() => false),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), FLUSH_TIMEOUT_MS);
      }),
    ]);
    if (flushed === null) reasons.push("il salvataggio della scena, ancora in corso");
    else if (!flushed) reasons.push(...sceneReasons());
    reasons.push(...dirtyForms().map((f) => f.label));
  } catch {
    reasons.push("la scena aperta");
  } finally {
    clearTimeout(timeout);
    try {
      await AppService.FlushDone(token, reasons.length === 0);
    } catch {
      // Late or unknown tokens are ignored by the backend; nothing to do.
    }
  }
  if (reasons.length > 0) useUnsavedStore.getState().showQuit(reasons);
}

/**
 * On the desktop the native menu catches the accelerator before the webview, but when both
 * the menu event and the key arrive, the action must run once: the same action from the other
 * source within this window is the same press.
 */
export const ACTION_DEDUPE_MS = 150;

export type ActionSource = "menu" | "keyboard";

const lastRun = new Map<string, { at: number; source: ActionSource }>();

export function resetActionDedupe(): void {
  lastRun.clear();
}

const LAYOUT_ACTIONS: ReadonlySet<string> = new Set([
  MENU_ACTIONS.toggleFocus,
  MENU_ACTIONS.toggleNavigator,
  MENU_ACTIONS.toggleInspector,
  MENU_ACTIONS.search,
  MENU_ACTIONS.shortcuts,
]);

/**
 * Layout, search and help actions: they change no project data, so nothing is saved first.
 * Shared by the native menu and the keyboard shortcuts (app/useGlobalShortcuts). Returns true
 * when the action is one of these (even if it did nothing).
 */
export function runLayoutAction(action: string, source: ActionSource): boolean {
  if (!LAYOUT_ACTIONS.has(action)) return false;
  const now = Date.now();
  const prev = lastRun.get(action);
  if (prev && prev.source !== source && now - prev.at < ACTION_DEDUPE_MS) return true;
  lastRun.set(action, { at: now, source });

  const hasProject = useProjectStore.getState().project !== null;
  switch (action) {
    case MENU_ACTIONS.toggleFocus:
      if (hasProject) toggleFocusMode();
      break;
    case MENU_ACTIONS.toggleNavigator:
      if (hasProject) useUiStore.getState().toggleNavigator();
      break;
    case MENU_ACTIONS.toggleInspector:
      if (hasProject) useUiStore.getState().toggleInspector();
      break;
    case MENU_ACTIONS.search:
      if (hasProject) useSearchStore.getState().openDialog();
      break;
    case MENU_ACTIONS.shortcuts:
      useUiStore.getState().openShortcuts();
      break;
  }
  return true;
}

/** soniae:menu: every action saves the pending draft first (except the layout ones). */
export async function handleMenuAction(action: string): Promise<void> {
  const project = useProjectStore.getState();
  if (runLayoutAction(action, "menu")) return;
  await useSceneStore.getState().flush();
  switch (action) {
    case MENU_ACTIONS.newProject:
      await project.beginCreate();
      break;
    case MENU_ACTIONS.openProject:
      await project.openWithDialog();
      break;
    case MENU_ACTIONS.closeProject:
      await project.closeProject();
      break;
    case MENU_ACTIONS.saveVersion:
      if (project.project) await useSceneStore.getState().saveVersion();
      break;
    default:
      // Unknown action from a newer backend: ignore.
      break;
  }
}
