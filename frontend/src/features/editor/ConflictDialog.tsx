import { useRef } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  TextField,
} from "@mui/material";
import { useSceneStore } from "../../stores/sceneStore";

/**
 * Shown when SaveDraft answers draft_conflict. The author's text is kept in
 * the editor; the choice decides which version wins. After «Usa la versione
 * salvata» the local text stays here, copyable.
 */
export function ConflictDialog() {
  const conflict = useSceneStore((s) => s.conflict);
  const resolve = useSceneStore((s) => s.resolveConflict);
  const dismiss = useSceneStore((s) => s.dismissConflict);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  if (!conflict) return null;

  if (conflict.resolution === "remote") {
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(conflict.localContent);
      } catch {
        // Clipboard blocked: select the text so Cmd/Ctrl+C works.
        fieldRef.current?.select();
      }
    };
    return (
      <Dialog
        open
        onClose={dismiss}
        fullWidth
        maxWidth="sm"
        aria-labelledby="conflict-remote-title"
      >
        <DialogTitle id="conflict-remote-title">Versione salvata caricata</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            Il tuo testo locale non è stato salvato. Se ti serve ancora, copialo qui sotto.
          </DialogContentText>
          <TextField
            multiline
            fullWidth
            minRows={6}
            maxRows={14}
            value={conflict.localContent}
            inputRef={fieldRef}
            slotProps={{ htmlInput: { readOnly: true, "aria-label": "Testo locale scartato" } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => void copy()}>Copia testo</Button>
          <Button variant="contained" onClick={dismiss}>
            Chiudi
          </Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      aria-labelledby="conflict-title"
      aria-describedby="conflict-text"
      // No dismissal by backdrop: the author must choose.
      onClose={() => undefined}
    >
      <DialogTitle id="conflict-title">La bozza è stata modificata altrove</DialogTitle>
      <DialogContent>
        <DialogContentText id="conflict-text">
          Il testo salvato nel progetto è cambiato mentre scrivevi, per esempio da un'altra
          finestra. Il tuo testo non è andato perso: scegli quale versione tenere.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => void resolve("remote")}>Usa la versione salvata</Button>
        <Button variant="contained" autoFocus onClick={() => void resolve("local")}>
          Mantieni il mio testo
        </Button>
      </DialogActions>
    </Dialog>
  );
}
