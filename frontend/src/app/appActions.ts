/** Reactions to events that come from the native shell (menu, window close). */
import { AppService } from "../lib/backend";
import { MENU_ACTIONS } from "../lib/events";
import { useProjectStore } from "../stores/projectStore";
import { useSceneStore } from "../stores/sceneStore";
import { useUiStore } from "../stores/uiStore";

/** The backend waits 3 s for FlushDone; answer before that even if saving hangs. */
export const FLUSH_TIMEOUT_MS = 2500;

/**
 * soniae:app:flush: save the pending draft and confirm with FlushDone, also
 * when saving fails or takes too long (the window must still be able to close;
 * unsaved text stays in the editor and the error is shown).
 */
export async function handleAppFlush(token: string): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      useSceneStore.getState().flush(),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, FLUSH_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // flush() reports its own errors in the store.
  } finally {
    clearTimeout(timeout);
    try {
      await AppService.FlushDone(token);
    } catch {
      // Late or unknown tokens are ignored by the backend; nothing to do.
    }
  }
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
