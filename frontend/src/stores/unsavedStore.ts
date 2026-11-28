/**
 * Forms with unsaved edits (Story Bible entry, Project, Pipeline settings)
 * and the dialogs that guard them.
 *
 * Forms keep their text in component state, so the stores cannot see it. A
 * mounted form registers a handle here; operations that would throw it away
 * (open, create or close a project, quit) ask first:
 *  - confirmUnsavedForms(): «Salva / Scarta / Annulla»; resolves true when the
 *    operation may go on (saved or discarded), false when the author cancels
 *    or a save fails (the form shows its own error);
 *  - the quit flow never waits for the author (the backend gives the window a
 *    few seconds): it answers FlushDone(saved=false) and shows the quit prompt
 *    («Esci comunque» / «Annulla») instead.
 */
import { create } from "zustand";
import { AppService } from "../lib/backend";
import { userMessage } from "../lib/errors";

export interface UnsavedForm {
  id: string;
  /** Italian noun phrase used in the dialogs, e.g. "la scheda della Story Bible". */
  label: string;
  isDirty: () => boolean;
  /** The form is valid, so «Salva» is offered. */
  canSave: () => boolean;
  /** Saves it; resolves true when the data is stored. Errors stay in the form. */
  save: () => Promise<boolean>;
}

const forms = new Map<string, UnsavedForm>();

/** Registers a mounted form; returns the unregister function. */
export function registerUnsavedForm(form: UnsavedForm): () => void {
  forms.set(form.id, form);
  return () => {
    if (forms.get(form.id) === form) forms.delete(form.id);
  };
}

/** The mounted forms that hold unsaved edits. */
export function dirtyForms(): UnsavedForm[] {
  return [...forms.values()].filter((f) => f.isDirty());
}

type LeaveDecision = "save" | "discard" | "cancel";

interface LeavePrompt {
  labels: string[];
  canSave: boolean;
  resolve: (d: LeaveDecision) => void;
}

interface QuitPrompt {
  /** What could not be saved (Italian noun phrases). */
  reasons: string[];
  busy: boolean;
  error: string | null;
}

interface UnsavedState {
  leave: LeavePrompt | null;
  /** The «Salva» of the leave prompt is running. */
  leaveBusy: boolean;
  quit: QuitPrompt | null;

  answerLeave: (d: LeaveDecision) => Promise<void>;
  showQuit: (reasons: string[]) => void;
  /** «Esci comunque». */
  quitAnyway: () => Promise<void>;
  /** «Annulla»: the window stays open. */
  cancelQuit: () => void;
}

export const useUnsavedStore = create<UnsavedState>()((set, get) => ({
  leave: null,
  leaveBusy: false,
  quit: null,

  answerLeave: async (d) => {
    const p = get().leave;
    if (!p || get().leaveBusy) return;
    if (d === "save") {
      set({ leaveBusy: true });
      let ok = true;
      for (const f of dirtyForms()) {
        try {
          if (!(await f.save())) ok = false;
        } catch {
          ok = false;
        }
        if (!ok) break;
      }
      set({ leave: null, leaveBusy: false });
      p.resolve(ok ? "save" : "cancel");
      return;
    }
    set({ leave: null });
    p.resolve(d);
  },

  showQuit: (reasons) => set({ quit: { reasons, busy: false, error: null } }),

  quitAnyway: async () => {
    const q = get().quit;
    if (!q || q.busy) return;
    set({ quit: { ...q, busy: true, error: null } });
    try {
      await AppService.QuitWithoutSaving();
    } catch (err) {
      set({ quit: { ...q, busy: false, error: userMessage(err) } });
    }
  },

  cancelQuit: () => {
    if (!get().quit?.busy) set({ quit: null });
  },
}));

/**
 * Asks what to do with the forms that hold unsaved edits. Resolves true when
 * the caller may go on (nothing to save, saved, or discarded by the author).
 */
export async function confirmUnsavedForms(): Promise<boolean> {
  const dirty = dirtyForms();
  if (dirty.length === 0) return true;
  // One prompt at a time: a second operation started meanwhile does not go on.
  if (useUnsavedStore.getState().leave) return false;
  const decision = await new Promise<LeaveDecision>((resolve) => {
    useUnsavedStore.setState({
      leave: {
        labels: dirty.map((f) => f.label),
        canSave: dirty.every((f) => f.canSave()),
        resolve,
      },
    });
  });
  return decision !== "cancel";
}

/** Test helper: forgets every registered form and prompt. */
export function resetUnsaved(): void {
  forms.clear();
  useUnsavedStore.setState({ leave: null, leaveBusy: false, quit: null });
}
