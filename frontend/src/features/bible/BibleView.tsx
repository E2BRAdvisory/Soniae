import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useBibleStore } from "../../stores/bibleStore";
import { BibleEditor } from "./BibleEditor";
import { BibleList } from "./BibleList";

/** Story Bible view: list by category on the left, entry editor on the right. */
export function BibleView() {
  const status = useBibleStore((s) => s.status);
  const error = useBibleStore((s) => s.error);
  const target = useBibleStore((s) => s.target);
  const pendingTarget = useBibleStore((s) => s.pendingTarget);
  const load = useBibleStore((s) => s.load);
  const clearError = useBibleStore((s) => s.clearError);
  const confirmPending = useBibleStore((s) => s.confirmPending);
  const cancelPending = useBibleStore((s) => s.cancelPending);

  const editorKey = !target ? "none" : "id" in target ? target.id : `new-${target.create}`;

  return (
    <Box
      sx={{
        height: "100%",
        display: "grid",
        gridTemplateColumns: "320px minmax(0, 1fr)",
        minHeight: 0,
      }}
    >
      <Box sx={{ borderRight: 1, borderColor: "divider", minHeight: 0 }}>
        <BibleList />
      </Box>
      <Box sx={{ minHeight: 0, overflow: "auto" }}>
        {status === "loading" && (
          <Stack direction="row" spacing={1} sx={{ p: 3, alignItems: "center" }}>
            <CircularProgress size={16} />
            <Typography variant="body2">Caricamento della Story Bible…</Typography>
          </Stack>
        )}
        {error && (
          <Alert
            severity="error"
            role="alert"
            sx={{ m: 2 }}
            onClose={clearError}
            action={
              status === "error" ? (
                <Button color="inherit" size="small" onClick={() => void load()}>
                  Riprova
                </Button>
              ) : undefined
            }
          >
            {error}
          </Alert>
        )}
        {target ? (
          <BibleEditor key={editorKey} target={target} />
        ) : (
          status !== "loading" && (
            <Box sx={{ p: 3 }}>
              <Typography color="text.secondary">
                Scegli una scheda dall'elenco o creane una nuova: personaggi, luoghi, regole del
                mondo e cronologia entrano nel contesto delle scene a cui le colleghi.
              </Typography>
            </Box>
          )
        )}
      </Box>

      <Dialog
        open={pendingTarget !== undefined}
        onClose={cancelPending}
        aria-labelledby="bible-discard-title"
      >
        <DialogTitle id="bible-discard-title">Modifiche non salvate</DialogTitle>
        <DialogContent>
          <DialogContentText>
            La scheda aperta ha modifiche non salvate. Se continui andranno perse.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelPending}>Resta sulla scheda</Button>
          <Button color="error" variant="contained" onClick={confirmPending}>
            Scarta e continua
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
