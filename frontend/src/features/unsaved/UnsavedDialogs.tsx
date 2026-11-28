import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";
import { useUnsavedStore } from "../../stores/unsavedStore";

function joinLabels(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} e ${labels[labels.length - 1]}`;
}

/**
 * Two dialogs of the unsaved-changes guard:
 *  - leaving the project (open, create, close): Salva / Scarta / Annulla;
 *  - quitting after a failed or incomplete save: Esci comunque / Annulla.
 */
export function UnsavedDialogs() {
  const leave = useUnsavedStore((s) => s.leave);
  const leaveBusy = useUnsavedStore((s) => s.leaveBusy);
  const quit = useUnsavedStore((s) => s.quit);
  const answerLeave = useUnsavedStore((s) => s.answerLeave);
  const quitAnyway = useUnsavedStore((s) => s.quitAnyway);
  const cancelQuit = useUnsavedStore((s) => s.cancelQuit);

  return (
    <>
      <Dialog
        open={leave !== null}
        onClose={() => void answerLeave("cancel")}
        aria-labelledby="unsaved-leave-title"
        aria-describedby="unsaved-leave-text"
      >
        <DialogTitle id="unsaved-leave-title">Modifiche non salvate</DialogTitle>
        <DialogContent>
          <DialogContentText id="unsaved-leave-text">
            Ci sono modifiche non salvate in: {joinLabels(leave?.labels ?? [])}.
            {leave?.canSave === false
              ? " Il modulo non è valido, quindi non si può salvare: correggilo oppure scarta le modifiche."
              : " Vuoi salvarle prima di continuare?"}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => void answerLeave("cancel")} disabled={leaveBusy} autoFocus>
            Annulla
          </Button>
          <Button color="error" onClick={() => void answerLeave("discard")} disabled={leaveBusy}>
            Scarta
          </Button>
          {leave?.canSave !== false && (
            <Button
              variant="contained"
              onClick={() => void answerLeave("save")}
              disabled={leaveBusy}
            >
              {leaveBusy ? "Salvataggio…" : "Salva"}
            </Button>
          )}
        </DialogActions>
      </Dialog>

      <Dialog
        open={quit !== null}
        onClose={cancelQuit}
        aria-labelledby="unsaved-quit-title"
        aria-describedby="unsaved-quit-text"
      >
        <DialogTitle id="unsaved-quit-title">Modifiche non salvate</DialogTitle>
        <DialogContent>
          <DialogContentText id="unsaved-quit-text">
            Non è stato possibile salvare: {joinLabels(quit?.reasons ?? [])}. Se esci ora le
            modifiche andranno perse. Annulla per restare: il testo resta nell'editor.
          </DialogContentText>
          {quit?.error && (
            <Alert severity="error" role="alert" sx={{ mt: 2 }}>
              {quit.error}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelQuit} disabled={quit?.busy} autoFocus>
            Annulla
          </Button>
          <Button color="error" onClick={() => void quitAnyway()} disabled={quit?.busy}>
            Esci comunque
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
