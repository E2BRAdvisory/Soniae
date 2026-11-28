import { useEffect } from "react";
import { Alert, Box, Button, Container, Paper, Stack, Typography } from "@mui/material";
import { EVENTS, onEvent } from "../../lib/events";
import { useMatrixStore } from "../../stores/matrixStore";
import { ProviderPanel } from "./ProviderPanel";
import { RolesPanel } from "./RolesPanel";

/**
 * Subscribes the Model Matrix window to soniae:config:changed and loads the
 * state. This window is a separate WebView with no drafts: it does not listen to
 * soniae:menu (Main Studio actions) nor to soniae:app:flush (only the window with
 * the editor answers it, or the app could close before the draft is saved).
 */
function useMatrixEvents(): void {
  useEffect(() => {
    const store = useMatrixStore.getState();
    const off = onEvent(EVENTS.configChanged, () => void useMatrixStore.getState().load());
    void store.load();
    void store.loadWarnings();
    return () => {
      off();
      useMatrixStore.getState().reset();
    };
  }, []);
}

/** Model Matrix window (FR-02, TR-05): providers, role matrix and token usage. */
export function MatrixWindow() {
  useMatrixEvents();
  const status = useMatrixStore((s) => s.status);
  const error = useMatrixStore((s) => s.error);
  const matrix = useMatrixStore((s) => s.matrix);
  const warnings = useMatrixStore((s) => s.warnings);
  const dismiss = useMatrixStore((s) => s.dismissWarnings);
  const load = useMatrixStore((s) => s.load);

  return (
    <Box component="main" aria-label="Model Matrix" sx={{ minHeight: "100vh", py: 3 }}>
      <Container maxWidth="xl">
        <Stack spacing={3}>
          <Typography variant="h5" component="h1">
            Model Matrix
          </Typography>
          {warnings.map((w, i) => (
            <Alert key={i} severity="warning" role="alert" onClose={dismiss}>
              {w}
            </Alert>
          ))}
          {error && (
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
          {status === "loading" && (
            <Typography color="text.secondary" role="status">
              Caricamento della configurazione...
            </Typography>
          )}
          {status === "ready" && (
            <>
              <ProviderPanel />
              {matrix && <RolesPanel matrix={matrix} />}
              <Paper
                variant="outlined"
                component="section"
                aria-labelledby="usage-title"
                sx={{ p: 2 }}
              >
                <Typography id="usage-title" variant="subtitle1" component="h2">
                  Consumo token
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Consumo token: disponibile in una versione successiva.
                </Typography>
              </Paper>
            </>
          )}
        </Stack>
      </Container>
    </Box>
  );
}
