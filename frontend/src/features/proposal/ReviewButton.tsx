import { useId } from "react";
import { Box, Button, FormControlLabel, Stack, Switch, Tooltip } from "@mui/material";
import { PipelineMode } from "../../lib/backend";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useUiStore } from "../../stores/uiStore";
import { useGenerateBlocker } from "./useGenerateBlocker";

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;

/**
 * «Write + Review» (the Writer, then the Reviewer) with the «Auto-Refine» option: when
 * the score is under the project threshold the Writer rewrites, up to the cycles set in
 * the project settings. The job is stopped from the Stop of «Genera», which takes its place.
 */
export function ReviewButton() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const active = usePipelineStore((s) => {
    const j = sceneId ? s.byScene[sceneId] : undefined;
    return j?.status === "starting" || j?.status === "running";
  });
  const generate = usePipelineStore((s) => s.generate);
  const autoRefine = useUiStore((s) => s.autoRefine);
  const setAutoRefine = useUiStore((s) => s.setAutoRefine);
  const blocker = useGenerateBlocker();
  const descId = useId();
  const reason = blocker ?? (active ? "Un job è già in corso su questa scena." : null);

  return (
    <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
      <Tooltip
        title={
          reason ??
          (autoRefine
            ? "Scrive, fa rivedere il testo e lo riscrive finché il voto supera la soglia del progetto."
            : "Scrive la scena e la fa valutare dal Revisore.")
        }
      >
        <Box component="span" sx={{ display: "inline-flex" }}>
          <Button
            size="small"
            variant="outlined"
            disabled={reason !== null}
            aria-describedby={reason ? descId : undefined}
            onClick={() =>
              void generate(
                autoRefine ? PipelineMode.ModeAutoRefine : PipelineMode.ModeWriterReview,
              )
            }
          >
            Write + Review
          </Button>
          {reason && (
            <Box id={descId} sx={visuallyHidden}>
              {reason}
            </Box>
          )}
        </Box>
      </Tooltip>
      <Tooltip title="Se il voto è sotto la soglia, il Writer riscrive con le istruzioni del Revisore (soglia e cicli: impostazioni del progetto).">
        <Box component="span">
          <FormControlLabel
            sx={{ m: 0 }}
            control={
              <Switch
                size="small"
                checked={autoRefine}
                onChange={(e) => setAutoRefine(e.target.checked)}
              />
            }
            label="Auto-Refine"
            slotProps={{ typography: { variant: "caption" } }}
          />
        </Box>
      </Tooltip>
    </Stack>
  );
}
