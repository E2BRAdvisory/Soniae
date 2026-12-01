/**
 * Dialogs of the revision history (FR-04): the preview of one revision and the
 * comparison of two (read-only diff). Both are driven by revisionsStore.dialog, so the
 * Inspector rows and the «Diff v1/v2» button of the top bar open the same windows.
 */
import { useMemo } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { DiffView } from "../diff/DiffView";
import { useDiffBlocks } from "../diff/useDiffBlocks";
import { MarkdownView } from "../proposal/MarkdownView";
import { AUTHOR_LABEL, revisionLabel } from "./revisionFormat";
import { useRevisionContent } from "./useRevisionContent";

/** Mounted once in the workspace. */
export function RevisionDialogs() {
  const dialog = useRevisionsStore((s) => s.dialog);
  return (
    <>
      {dialog?.kind === "preview" && <PreviewDialog revisionId={dialog.revisionId} />}
      {dialog?.kind === "compare" && (
        <CompareDialog baseId={dialog.baseId} otherId={dialog.otherId} />
      )}
    </>
  );
}

function PreviewDialog({ revisionId }: { revisionId: string }) {
  const items = useRevisionsStore((s) => s.items);
  const close = useRevisionsStore((s) => s.closeDialog);
  const openCompare = useRevisionsStore((s) => s.openCompare);
  const activeId = useSceneStore((s) => s.node?.activeRevisionId ?? null);
  const rev = items.find((r) => r.id === revisionId);
  const { text, error } = useRevisionContent(revisionId);

  return (
    <Dialog open onClose={close} fullWidth maxWidth="md" aria-labelledby="revision-preview-title">
      <DialogTitle id="revision-preview-title">
        {rev ? `Versione v${rev.versionNum} · ${AUTHOR_LABEL[rev.authorType]}` : "Versione"}
      </DialogTitle>
      <DialogContent dividers>
        {error && (
          <Alert severity="error" role="alert">
            {error}
          </Alert>
        )}
        {!error && text === null && <Loading text="Lettura della versione…" />}
        {text !== null &&
          (text.trim() === "" ? (
            <Typography color="text.secondary">Questa versione è vuota.</Typography>
          ) : (
            <MarkdownView text={text} />
          ))}
      </DialogContent>
      <DialogActions>
        {activeId && activeId !== revisionId && (
          <Button onClick={() => openCompare(revisionId, activeId)}>Confronta con l'attiva</Button>
        )}
        <Button onClick={close}>Chiudi</Button>
      </DialogActions>
    </Dialog>
  );
}

function Loading({ text }: { text: string }) {
  return (
    <Stack direction="row" spacing={1} role="status" sx={{ alignItems: "center", py: 2 }}>
      <CircularProgress size={16} />
      <Typography variant="body2">{text}</Typography>
    </Stack>
  );
}

/** Two revisions of the open scene side by side (or inline), read-only. */
function CompareDialog({ baseId, otherId }: { baseId: string; otherId: string }) {
  const items = useRevisionsStore((s) => s.items);
  const close = useRevisionsStore((s) => s.closeDialog);
  const setSide = useRevisionsStore((s) => s.setCompareSide);
  const base = useRevisionContent(baseId);
  const other = useRevisionContent(otherId);
  const diff = useDiffBlocks(base.text, other.text);
  const baseRev = items.find((r) => r.id === baseId);
  const otherRev = items.find((r) => r.id === otherId);
  const readError = base.error ?? other.error;

  const options = useMemo(
    () =>
      items.map((r) => (
        <MenuItem key={r.id} value={r.id}>
          {revisionLabel(r)}
        </MenuItem>
      )),
    [items],
  );

  return (
    <Dialog
      open
      onClose={close}
      fullWidth
      maxWidth="xl"
      aria-labelledby="revision-compare-title"
      slotProps={{ paper: { sx: { height: "90vh" } } }}
    >
      <DialogTitle id="revision-compare-title">Confronto tra versioni</DialogTitle>
      <DialogContent dividers>
        <Stack direction="row" spacing={2} sx={{ mb: 2 }}>
          <TextField
            select
            size="small"
            label="Versione di partenza"
            value={baseRev ? baseId : ""}
            onChange={(e) => setSide("base", e.target.value)}
            sx={{ flex: 1 }}
          >
            {options}
          </TextField>
          <TextField
            select
            size="small"
            label="Versione da confrontare"
            value={otherRev ? otherId : ""}
            onChange={(e) => setSide("other", e.target.value)}
            sx={{ flex: 1 }}
          >
            {options}
          </TextField>
        </Stack>
        {readError && (
          <Alert severity="error" role="alert">
            {readError}
          </Alert>
        )}
        {diff.status === "error" && (
          <Alert severity="error" role="alert">
            {diff.error}
          </Alert>
        )}
        {!readError && diff.status === "loading" && <Loading text="Preparazione del confronto…" />}
        {diff.status === "ready" && (
          <Box aria-busy={false}>
            <DiffView
              blocks={diff.blocks}
              readOnly
              baseLabel={
                baseRev
                  ? `v${baseRev.versionNum} · ${AUTHOR_LABEL[baseRev.authorType]}`
                  : "Partenza"
              }
              otherLabel={
                otherRev
                  ? `v${otherRev.versionNum} · ${AUTHOR_LABEL[otherRev.authorType]}`
                  : "Confronto"
              }
              label="Differenze tra le due versioni"
            />
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Chiudi</Button>
      </DialogActions>
    </Dialog>
  );
}
