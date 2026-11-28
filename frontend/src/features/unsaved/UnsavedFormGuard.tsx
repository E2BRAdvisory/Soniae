import { useEffect, useRef } from "react";
import { registerUnsavedForm } from "../../stores/unsavedStore";

/**
 * Renders nothing; registers a form with unsaved edits while it is mounted (a component rather than a hook: the React Compiler does not accept closures handed to a hook), so that opening,
 * creating or closing a project and quitting can ask before throwing them away.
 * The latest values are read through a ref: the registration does not change on
 * every keystroke.
 */
export function UnsavedFormGuard({
  id,
  label,
  dirty,
  isValid,
  save,
}: {
  id: string;
  label: string;
  dirty: boolean;
  /** The form is valid: «Salva» is offered by the dialog. */
  isValid: () => boolean;
  /** Saves the form; true when stored. Errors are shown by the form itself. */
  save: () => Promise<boolean>;
}): null {
  const ref = useRef({ dirty, isValid, save });
  useEffect(() => {
    ref.current = { dirty, isValid, save };
  });
  useEffect(
    () =>
      registerUnsavedForm({
        id,
        label,
        isDirty: () => ref.current.dirty,
        canSave: () => ref.current.isValid(),
        save: () => ref.current.save(),
      }),
    [id, label],
  );
  return null;
}
