import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { SceneStatus } from "../../lib/backend";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useSummaryStore } from "../../stores/summaryStore";

/** Why the scene cannot be approved right now, or null. */
function useApproveBlocker(): string | null {
  const sceneId = useSceneStore((s) => s.sceneId);
  const ready = useSceneStore((s) => s.loadStatus === "ready");
  const conflict = useSceneStore((s) => s.conflict !== null);
  const approving = useSceneStore((s) => s.approving);
  const job = usePipelineStore((s) => (sceneId ? s.byScene[sceneId] : undefined));
  if (!sceneId || !ready) return "Apri una scena per approvarla.";
  if (approving) return "Approvazione in corso…";
  if (job && (job.status === "starting" || job.status === "running")) {
    return "Attendi la fine del job o fermalo prima di approvare.";
  }
  if (job?.status === "completed" && !job.staleBase) {
    return "Accetta o scarta la proposta in corso prima di approvare.";
  }
  if (conflict) return "Risolvi prima il conflitto della bozza.";
  return null;
}

/**
 * «✓ Approva & Aggiorna Rolling Summary» (ADR 0016): ApproveScene on the active
 * revision, then the feedback of the Summarizer job. The approval stands even when
 * the summary fails: the scene stays approved and the summary is missing.
 */
export function ApproveSection() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const status = useSceneStore((s) => s.node?.status ?? SceneStatus.StatusDraft);
  const approving = useSceneStore((s) => s.approving);
  const approve = useSceneStore((s) => s.approve);
  const blocker = useApproveBlocker();
  const approved = status === SceneStatus.StatusApproved;

  return (
    <Stack spacing={1}>
      <Button
        variant="contained"
        color="success"
        fullWidth
        disabled={blocker !== null || approved}
        startIcon={approving ? <CircularProgress size={14} color="inherit" /> : undefined}
        onClick={() => void approve()}
      >
        ✓ Approva &amp; Aggiorna Rolling Summary
      </Button>
      {(blocker || approved) && (
        <Typography variant="caption" color="text.secondary">
          {approved
            ? "Scena approvata. Per ritoccarla riportala a «Bozza» o «Da Rivedere»: il riassunto verrà azzerato."
            : blocker}
        </Typography>
      )}
      {sceneId && <SummaryFeedback sceneId={sceneId} />}
    </Stack>
  );
}

function SummaryFeedback({ sceneId }: { sceneId: string }) {
  const entry = useSummaryStore((s) => s.byScene[sceneId]);
  const status = useSceneStore((s) => s.node?.status);
  if (!entry || status !== SceneStatus.StatusApproved) return null;
  if (entry.status === "running") {
    return (
      <Stack direction="row" spacing={1} role="status" sx={{ alignItems: "center" }}>
        <CircularProgress size={14} />
        <Typography variant="body2">Aggiornamento del Rolling Summary…</Typography>
      </Stack>
    );
  }
  if (entry.status === "failed") {
    return (
      <Alert severity="warning" role="alert">
        La scena è approvata, ma il riassunto non è stato aggiornato. {entry.error}
      </Alert>
    );
  }
  return (
    <Box role="status">
      <Typography variant="body2" color="success.main">
        Rolling Summary aggiornato.
      </Typography>
      {entry.facts.length > 0 && (
        <Box component="details" sx={{ color: "text.secondary", mt: 0.5 }}>
          <summary>Fatti estratti dalla scena ({entry.facts.length})</summary>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {entry.facts.map((f, i) => (
              <Typography component="li" variant="caption" key={`${i}:${f}`}>
                {f}
              </Typography>
            ))}
          </Box>
          <Typography variant="caption" component="p" sx={{ mt: 0.5 }}>
            Sono solo informativi: non vengono scritti nella Story Bible.
          </Typography>
        </Box>
      )}
    </Box>
  );
}
