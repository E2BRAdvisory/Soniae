import { useEffect } from "react";
import { Alert, Box, Button, CircularProgress, Stack, Typography } from "@mui/material";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { MetaForm } from "./MetaForm";
import { SettingsForm } from "./SettingsForm";

/** Project view: metadata (FR-01.2) and pipeline settings. */
export function ProjectView() {
  const meta = useProjectMetaStore((s) => s.meta);
  const settings = useProjectMetaStore((s) => s.settings);
  const status = useProjectMetaStore((s) => s.status);
  const error = useProjectMetaStore((s) => s.error);
  const load = useProjectMetaStore((s) => s.load);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Box sx={{ height: "100%", overflow: "auto" }}>
      <Stack spacing={4} sx={{ p: 3, maxWidth: 820 }}>
        {status === "loading" && (
          <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
            <CircularProgress size={16} />
            <Typography variant="body2">Caricamento del progetto…</Typography>
          </Stack>
        )}
        {status === "error" && (
          <Alert
            severity="error"
            role="alert"
            action={
              <Button color="inherit" size="small" onClick={() => void load()}>
                Riprova
              </Button>
            }
          >
            {error}
          </Alert>
        )}
        {meta && <MetaForm meta={meta} />}
        {settings && <SettingsForm settings={settings} />}
      </Stack>
    </Box>
  );
}
