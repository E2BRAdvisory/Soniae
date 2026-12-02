import { useEffect } from "react";
import { Alert, Box, Button, Container, Stack, Typography } from "@mui/material";
import { EVENTS, onEvent } from "../../lib/events";
import { useMatrixStore } from "../../stores/matrixStore";
import { useUsageStore } from "../../stores/usageStore";
import { CritiquePanel } from "./CritiquePanel";
import { ProviderPanel } from "./ProviderPanel";
import { RolesPanel } from "./RolesPanel";
import { UsagePanel } from "./UsagePanel";
import { SoniaeMark } from "../../brand/SoniaeMark";

/**
 * Subscribes the Model Matrix window to soniae:config:changed (providers and
 * roles), soniae:usage (live token consumption) and soniae:project:changed (the
 * consumption belongs to the open project), and loads the state. At start every
 * provider is also verified once. This window is a separate WebView with no drafts: it does not listen to
 * soniae:menu (Main Studio actions) nor to soniae:app:flush (only the window with
 * the editor answers it, or the app could close before the draft is saved).
 */
function useMatrixEvents(): void {
  useEffect(() => {
    const store = useMatrixStore.getState();
    const usage = useUsageStore.getState();
    const offs = [
      onEvent(EVENTS.configChanged, () => void useMatrixStore.getState().load()),
      onEvent(EVENTS.usage, (ev) => useUsageStore.getState().applyEvent(ev)),
      onEvent(EVENTS.projectChanged, () => void useUsageStore.getState().load()),
    ];
    void store.load().then(() => store.checkProviders());
    void store.loadWarnings();
    void usage.start();
    return () => {
      offs.forEach((off) => off());
      useMatrixStore.getState().reset();
      useUsageStore.getState().reset();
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
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <SoniaeMark size={32} />
            <Typography variant="h5" component="h1">
              Model Matrix
            </Typography>
          </Stack>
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
              <UsagePanel />
              <CritiquePanel />
            </>
          )}
        </Stack>
      </Container>
    </Box>
  );
}
