import { Button, Stack, Typography } from "@mui/material";
import { useSceneStore, type SaveStatus as Status } from "../../stores/sceneStore";

const LABEL: Record<Status, string> = {
  saved: "Salvato",
  saving: "Salvataggio…",
  dirty: "Modifiche non salvate",
  error: "Errore",
};

/** Autosave indicator: Salvato / Salvataggio… / Modifiche non salvate / Errore. */
export function SaveStatus() {
  const status = useSceneStore((s) => s.saveStatus);
  const error = useSceneStore((s) => s.saveError);
  const flush = useSceneStore((s) => s.flush);
  const conflict = useSceneStore((s) => s.conflict);

  return (
    <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
      <Typography
        variant="caption"
        role="status"
        aria-live="polite"
        color={status === "error" ? "error" : "text.secondary"}
      >
        {LABEL[status]}
        {status === "error" && error ? `: ${error}` : ""}
      </Typography>
      {status === "error" && !conflict && (
        <Button size="small" onClick={() => void flush()}>
          Riprova
        </Button>
      )}
    </Stack>
  );
}
