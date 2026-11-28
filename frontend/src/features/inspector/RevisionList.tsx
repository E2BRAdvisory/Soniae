import { Box, Chip, Stack, Typography } from "@mui/material";
import { AuthorType } from "../../lib/backend";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";

const AUTHOR_LABEL: Record<AuthorType, string> = {
  [AuthorType.$zero]: "",
  [AuthorType.AuthorHuman]: "Umano",
  [AuthorType.AuthorWriterAI]: "AI",
  [AuthorType.AuthorRefineAI]: "AI",
};

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
}

/** Compact revision list of the open scene (the full history and the diff come later). */
export function RevisionList() {
  const items = useRevisionsStore((s) => s.items);
  const status = useRevisionsStore((s) => s.status);
  const error = useRevisionsStore((s) => s.error);
  const activeId = useSceneStore((s) => s.node?.activeRevisionId ?? null);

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
  return (
    <Box component="ul" aria-label="Revisioni della scena" sx={{ m: 0, p: 0, listStyle: "none" }}>
      {items.map((r) => (
        <Box
          component="li"
          key={r.id}
          sx={{ py: 0.5, borderBottom: 1, borderColor: "divider", "&:last-child": { border: 0 } }}
        >
          <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", flexWrap: "wrap" }}>
            <Typography variant="body2" component="span" sx={{ fontWeight: 600 }}>
              v{r.versionNum}
            </Typography>
            <Typography variant="body2" component="span">
              {AUTHOR_LABEL[r.authorType]}
            </Typography>
            {r.id === activeId && <Chip size="small" label="attiva" color="primary" />}
          </Stack>
          <Typography variant="caption" color="text.secondary" component="div">
            {r.modelUsed ? `${r.modelUsed} · ` : ""}
            {formatDate(r.createdAt)} · {r.wordCount} parole
          </Typography>
        </Box>
      ))}
    </Box>
  );
}
