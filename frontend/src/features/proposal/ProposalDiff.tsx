/**
 * Diff between the author's text and a finished AI proposal (FR-04, ADR 0007): the author
 * accepts or rejects each block and «Applica selezione» sends the merged text through the
 * same path as «Accetta proposta» (pipelineStore.accept). The AI text never replaces the
 * draft without this decision. Not shown while the job streams.
 */
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { usePipelineStore } from "../../stores/pipelineStore";
import { DiffView } from "../diff/DiffView";
import { useBlockDecisions } from "../diff/useBlockDecisions";
import { useDiffBlocks } from "../diff/useDiffBlocks";
import { useRevisionContent } from "../inspector/useRevisionContent";
import { splitSingleNewlines } from "../../lib/paragraphs";

export const NO_BASE_TEXT =
  "Non trovo la versione del tuo testo da cui è partita la generazione: il confronto non è disponibile. Puoi comunque accettare o scartare la proposta intera.";

export function ProposalDiff({ sceneId }: { sceneId: string }) {
  const snapshotId = usePipelineStore((s) => s.byScene[sceneId]?.snapshotRevisionId ?? "");
  const proposal = usePipelineStore((s) => s.byScene[sceneId]?.proposal ?? "");
  const busy = usePipelineStore((s) => {
    const j = s.byScene[sceneId];
    return !j || j.accepting || j.staleBase;
  });
  const accepting = usePipelineStore((s) => s.byScene[sceneId]?.accepting ?? false);
  const accept = usePipelineStore((s) => s.accept);
  const base = useRevisionContent(snapshotId || null);
  // Same paragraph repair as «Accetta proposta»: models that separate paragraphs with a
  // single newline would otherwise collapse into one block and merge as one paragraph.
  const diff = useDiffBlocks(base.text, splitSingleNewlines(proposal));
  const sel = useBlockDecisions(diff.blocks);

  if (!snapshotId) {
    return (
      <Alert severity="warning" role="status">
        {NO_BASE_TEXT}
      </Alert>
    );
  }
  if (base.error) {
    return (
      <Alert severity="error" role="alert">
        {base.error}
      </Alert>
    );
  }
  if (diff.status === "error") {
    return (
      <Alert severity="error" role="alert">
        {diff.error}
      </Alert>
    );
  }
  if (diff.status === "loading") {
    return (
      <Stack direction="row" spacing={1} role="status" sx={{ alignItems: "center", py: 1 }}>
        <CircularProgress size={16} />
        <Typography variant="body2">Preparazione del confronto…</Typography>
      </Stack>
    );
  }

  return (
    <Box>
      <DiffView
        blocks={diff.blocks}
        baseLabel="Il tuo testo"
        otherLabel="Proposta AI"
        label="Differenze tra il tuo testo e la proposta"
        defaultMode="inline"
        decisions={sel.decisions}
        onDecide={sel.decide}
        onDecideAll={sel.decideAll}
      />
      <Stack
        direction="row"
        spacing={1}
        sx={{
          position: "sticky",
          bottom: 0,
          mt: 1.5,
          py: 1,
          bgcolor: "background.paper",
          borderTop: 1,
          borderColor: "divider",
          alignItems: "center",
        }}
      >
        <Button
          size="small"
          variant="contained"
          disabled={busy || sel.total === 0}
          onClick={() => void accept(sceneId, { merged: sel.merged })}
        >
          {accepting ? "Applicazione…" : "Applica selezione"}
        </Button>
        {sel.total > 0 && (
          <Typography variant="caption" color="text.secondary">
            {sel.accepted} di {sel.total} modifiche nel testo finale; le altre restano come le hai
            scritte.
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
