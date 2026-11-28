import { useId } from "react";
import { Box, Button, Tooltip } from "@mui/material";
import { useSceneStore } from "../../stores/sceneStore";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useGenerateBlocker } from "./useGenerateBlocker";

const visuallyHidden = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
} as const;

const GENERATE_HINT = "Genera la scena con il Writer (Ctrl/Cmd+Invio).";

/** «Genera» / «Rigenera», or «Stop» while the job of the open scene runs. */
export function GenerateButton({ fullWidth = false }: { fullWidth?: boolean }) {
  const sceneId = useSceneStore((s) => s.sceneId);
  const job = usePipelineStore((s) => (sceneId ? s.byScene[sceneId] : undefined));
  const generate = usePipelineStore((s) => s.generate);
  const stop = usePipelineStore((s) => s.stop);
  const blocker = useGenerateBlocker();
  const descId = useId();

  if (sceneId && (job?.status === "starting" || job?.status === "running")) {
    return (
      <Button
        size="small"
        color="error"
        variant="outlined"
        fullWidth={fullWidth}
        disabled={job.stopping}
        onClick={() => void stop(sceneId)}
      >
        {job.stopping ? "Interruzione in corso…" : "Stop"}
      </Button>
    );
  }
  const again = job?.status === "failed" || job?.status === "canceled" || job?.staleBase;
  return (
    <Tooltip title={blocker ?? GENERATE_HINT}>
      <Box component="span" sx={{ display: fullWidth ? "block" : "inline-flex" }}>
        <Button
          size="small"
          variant="contained"
          fullWidth={fullWidth}
          disabled={blocker !== null}
          aria-describedby={blocker ? descId : undefined}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          onClick={() => void generate()}
        >
          {again ? "Rigenera" : "Genera"}
        </Button>
        {blocker && (
          <Box id={descId} sx={visuallyHidden}>
            {blocker}
          </Box>
        )}
      </Box>
    </Tooltip>
  );
}
