import { useBibleStore } from "../stores/bibleStore";
import { useSceneStore } from "../stores/sceneStore";
import { useUiStore, type StudioView } from "../stores/uiStore";

/**
 * Changes the center view. The open scene (draft and beat) is saved first;
 * if that fails the view does not change and the reason is shown, so nothing
 * the author typed can be lost by a click on a tab.
 */
export async function switchView(view: StudioView): Promise<boolean> {
  const ui = useUiStore.getState();
  if (ui.view === view) return true;
  const ok = await useSceneStore.getState().flush();
  if (!ok) {
    useUiStore
      .getState()
      .setViewError(
        "Il testo della scena aperta non è stato salvato: la vista non è cambiata. Controlla lo stato di salvataggio nell'editor.",
      );
    return false;
  }
  useUiStore.getState().setView(view);
  return true;
}

/** Opens a Story Bible entry in the Story Bible view (from an Inspector tag). */
export async function openBibleEntry(id: string): Promise<void> {
  if (await switchView("bible")) useBibleStore.getState().select({ id });
}
