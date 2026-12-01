import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { SCORE_MAX } from "../reviewer/reviewFormat";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { AUTHOR_LABEL, formatDate, formatScore, scoreColor } from "./revisionFormat";

/** Pass mark used for the score colors until the project settings are loaded. */
const DEFAULT_THRESHOLD = 7;

/**
 * Revision history of the open scene (FR-04): author, model, score of the Reviewer, date and
 * words. A click opens the preview; «Confronta con l'attiva» opens the diff; «Ripristina»
 * makes an old text the current one (a new human revision: nothing is rewritten).
 */
export function RevisionList() {
  const items = useRevisionsStore((s) => s.items);
  const status = useRevisionsStore((s) => s.status);
  const error = useRevisionsStore((s) => s.error);
  const restoring = useRevisionsStore((s) => s.restoring);
  const restoreError = useRevisionsStore((s) => s.restoreError);
  const openPreview = useRevisionsStore((s) => s.openPreview);
  const openCompare = useRevisionsStore((s) => s.openCompare);
  const restore = useRevisionsStore((s) => s.restore);
  const clearRestoreError = useRevisionsStore((s) => s.clearRestoreError);
  const sceneId = useSceneStore((s) => s.sceneId);
  const activeId = useSceneStore((s) => s.node?.activeRevisionId ?? null);
  const locked = useSceneStore((s) => s.locked);
  const hasJob = usePipelineStore((s) => (sceneId ? sceneId in s.byScene : false));
  const threshold = useProjectMetaStore((s) => s.settings?.refineThreshold) ?? DEFAULT_THRESHOLD;
  const [confirmId, setConfirmId] = useState<string | null>(null);

  if (status === "error") {
    return (
      <Typography variant="body2" color="error" role="alert">
        {error}
      </Typography>
    );
  }
  if (status === "ready" && items.length === 0) {
    return (
      <Typography variant="body2" color="text.secondary">
        Nessuna versione salvata. «Salva versione» o l'approvazione ne creano una.
      </Typography>
    );
  }

  const blocked = locked || hasJob || restoring;
  const target = items.find((r) => r.id === confirmId);

  return (
    <>
      <Box component="ul" aria-label="Revisioni della scena" sx={{ m: 0, p: 0, listStyle: "none" }}>
        {items.map((r) => {
          const isActive = r.id === activeId;
          return (
            <Box
              component="li"
              key={r.id}
              sx={{
                py: 0.5,
                borderBottom: 1,
                borderColor: "divider",
                "&:last-child": { border: 0 },
              }}
            >
              <ButtonBase
                onClick={() => openPreview(r.id)}
                aria-label={`Anteprima della versione ${r.versionNum}`}
                sx={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  borderRadius: 0.5,
                  px: 0.5,
                  "&:focus-visible": {
                    outline: 2,
                    outlineStyle: "solid",
                    outlineColor: "primary.main",
                  },
                }}
              >
                <Stack
                  direction="row"
                  spacing={0.75}
                  sx={{ alignItems: "center", flexWrap: "wrap" }}
                >
                  <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>
                    v{r.versionNum}
                  </Typography>
                  <Typography variant="body2" component="span">
                    {AUTHOR_LABEL[r.authorType]}
                  </Typography>
                  {isActive && <Chip size="small" label="attiva" color="primary" />}
                  {r.score !== null && r.score !== undefined && (
                    <Chip
                      size="small"
                      variant="outlined"
                      color={scoreColor(r.score, threshold)}
                      label={`${formatScore(r.score)}/${SCORE_MAX}`}
                      title={`Voto del Revisore: ${formatScore(r.score)} su ${SCORE_MAX}`}
                    />
                  )}
                </Stack>
                <Typography variant="caption" color="text.secondary" component="div">
                  {r.modelUsed ? `${r.modelUsed} · ` : ""}
                  {formatDate(r.createdAt)} · {r.wordCount} parole
                </Typography>
              </ButtonBase>
              {!isActive && (
                <Stack direction="row" spacing={0.5} sx={{ flexWrap: "wrap", mt: 0.25 }}>
                  {activeId && (
                    <Button
                      size="small"
                      aria-label={`Confronta la versione ${r.versionNum} con l'attiva`}
                      onClick={() => openCompare(r.id, activeId)}
                    >
                      Confronta con l'attiva
                    </Button>
                  )}
                  <Button
                    size="small"
                    aria-label={`Ripristina la versione ${r.versionNum}`}
                    disabled={blocked}
                    onClick={() => {
                      clearRestoreError();
                      setConfirmId(r.id);
                    }}
                  >
                    Ripristina
                  </Button>
                </Stack>
              )}
            </Box>
          );
        })}
      </Box>
      {(locked || hasJob) && items.length > 1 && (
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 0.5 }}>
          Il ripristino è disponibile quando la scena non ha una generazione o una proposta in
          corso.
        </Typography>
      )}
      {restoreError && !confirmId && (
        <Alert severity="error" role="alert" sx={{ mt: 1 }} onClose={clearRestoreError}>
          {restoreError}
        </Alert>
      )}
      <Dialog
        open={target !== undefined}
        onClose={() => !restoring && setConfirmId(null)}
        aria-labelledby="restore-title"
      >
        <DialogTitle id="restore-title">Ripristinare la versione {target?.versionNum}?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Il testo di questa versione diventerà la bozza corrente, come nuova versione attiva. Il
            testo attuale resta nella cronologia, che non viene mai riscritta.
          </DialogContentText>
          {restoreError && (
            <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>
              {restoreError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button disabled={restoring} onClick={() => setConfirmId(null)}>
            Annulla
          </Button>
          <Button
            variant="contained"
            disabled={restoring}
            onClick={() => {
              if (!target) return;
              void restore(target.id).then((ok) => {
                // On failure the dialog stays open with the reason; it closes on success.
                if (ok) setConfirmId(null);
              });
            }}
          >
            {restoring ? "Ripristino…" : "Ripristina"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
