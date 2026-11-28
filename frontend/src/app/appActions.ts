/** Reactions to events that come from the native shell (menu, window close). */
import { AppService } from "../lib/backend";
import { MENU_ACTIONS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { dirtyForms, useUnsavedStore } from "../stores/unsavedStore";
import { useUiStore } from "../stores/uiStore";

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

/** soniae:menu: every action saves the pending draft first. */
export async function handleMenuAction(action: string): Promise<void> {
  const project = useProjectStore.getState();
  if (action === MENU_ACTIONS.toggleFocus) {
    useUiStore.getState().toggleFocus();
    return;
  }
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
