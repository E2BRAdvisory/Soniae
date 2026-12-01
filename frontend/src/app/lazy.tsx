import { Component, Suspense, useState, type ErrorInfo, type ReactNode } from "react";
import { Alert, Box, Button, CircularProgress } from "@mui/material";

/**
 * Fallback of the lazily loaded views and windows: a small spinner announced to screen
 * readers. Chunks come from the embedded assets, so it shows for a few milliseconds at most.
 */
export function LoadingFallback({ label = "Caricamento in corso…" }: { label?: string }) {
  return (
    <Box
      role="status"
      aria-live="polite"
      aria-label={label}
      sx={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", p: 4 }}
    >
      <CircularProgress size={24} aria-hidden />
    </Box>
  );
}

/**
 * Renders its children from the first time `open` is true onwards (and keeps them mounted, so
 * the dialog can run its close transition). Used with React.lazy dialogs: the chunk is
 * downloaded when the author opens the dialog for the first time, not at startup.
 */
export function OnFirstOpen({ open, children }: { open: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  return seen ? <>{children}</> : null;
}

/**
 * Catches a failed dynamic import() (chunk missing or unreadable): without it the error would
 * unmount the whole React tree. It only offers a reload; unsaved changes are handled by the
 * main bundle (flush and unsaved dialogs), which this boundary does not touch.
 */
export class ChunkErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("lazy chunk failed", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Alert
        severity="error"
        role="alert"
        sx={{ m: 2 }}
        action={
          <Button color="inherit" size="small" onClick={() => window.location.reload()}>
            Riprova
          </Button>
        }
      >
        Non sono riuscito a caricare questa parte dell'app. Riprova a ricaricare la pagina.
      </Alert>
    );
  }
}

/** Suspense for the lazy chunks, with the error boundary around it. */
export function LazyBoundary({ fallback, children }: { fallback: ReactNode; children: ReactNode }) {
  return (
    <ChunkErrorBoundary>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ChunkErrorBoundary>
  );
}
