import { useEffect } from "react";
import { Alert, Box, Button, CircularProgress, Paper, Stack, Typography } from "@mui/material";
import { useBackendStore } from "../stores/backendStore";

/** Root component. In M0 it only proves the Go ↔ React binding works. */
export function App() {
  const { status, info, error, ping } = useBackendStore();

  useEffect(() => {
    void ping();
  }, [ping]);

  return (
    <Box component="main" sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 4 }}>
      <Paper elevation={0} variant="outlined" sx={{ p: 4, maxWidth: 520, width: "100%" }}>
        <Stack spacing={2}>
          <Typography variant="h4" component="h1">
            Soniae
          </Typography>
          <Typography color="text.secondary">
            Studio editoriale local-first per opere narrative.
          </Typography>

          {status === "loading" && (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
              <CircularProgress size={16} />
              <Typography variant="body2">Connessione al backend…</Typography>
            </Stack>
          )}
          {status === "ready" && info && (
            <Alert severity="success">
              Backend pronto: {info.app} {info.version} ({info.goVersion}, {info.platform})
            </Alert>
          )}
          {status === "error" && (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={() => void ping()}>
                  Riprova
                </Button>
              }
            >
              Backend non raggiungibile: {error}
            </Alert>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}
