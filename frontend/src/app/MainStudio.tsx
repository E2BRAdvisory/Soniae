import { lazy, useEffect } from "react";
import { Alert, Box } from "@mui/material";
import { UnsavedDialogs } from "../features/unsaved/UnsavedDialogs";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore } from "../stores/uiStore";
import { SkipLink } from "./SkipLink";
import { LazyBoundary, LoadingFallback, OnFirstOpen } from "./lazy";
import { useGlobalShortcuts } from "./useGlobalShortcuts";
import { useMainStudioEvents } from "./useMainStudioEvents";

// The panels only exist with a project, the start screen only without: each is a chunk of its own.
const Workspace = lazy(() => import("./Workspace").then((m) => ({ default: m.Workspace })));
const StartScreen = lazy(() =>
  import("../features/start/StartScreen").then((m) => ({ default: m.StartScreen })),
);
const NewProjectDialog = lazy(() =>
  import("../features/start/NewProjectDialog").then((m) => ({ default: m.NewProjectDialog })),
);
const ShortcutsDialog = lazy(() =>
  import("../features/shortcuts/ShortcutsDialog").then((m) => ({ default: m.ShortcutsDialog })),
);
const PreferencesDialog = lazy(() =>
  import("../features/preferences/PreferencesDialog").then((m) => ({
    default: m.PreferencesDialog,
  })),
);

/** Main Studio window: start screen without a project, three panels with one. */
export function MainStudio() {
  useMainStudioEvents();
  useGlobalShortcuts();
  const booted = useProjectStore((s) => s.booted);
  const project = useProjectStore((s) => s.project);
  const generation = useProjectStore((s) => s.generation);
  const error = useProjectStore((s) => s.error);
  const pendingCreate = useProjectStore((s) => s.pendingCreate);
  const clearError = useProjectStore((s) => s.clearError);
  const shortcutsOpen = useUiStore((s) => s.shortcutsOpen);
  const preferencesOpen = useUiStore((s) => s.preferencesOpen);

  // Starts downloading the panels right after the first paint, in parallel with the boot
  // (recent projects): the chunk is ready when the project opens, with no extra round trip.
  useEffect(() => {
    void import("./Workspace");
  }, []);

  if (!booted) return null;

  return (
    <>
      {project && <SkipLink />}
      {error && !pendingCreate && (
        <Box
          sx={{
            position: "fixed",
            top: 8,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: "snackbar",
            width: "min(640px, 92vw)",
          }}
        >
          <Alert severity="error" onClose={clearError} role="alert">
            {error}
          </Alert>
        </Box>
      )}
      <LazyBoundary fallback={<LoadingFallback />}>
        {project ? <Workspace key={generation} /> : <StartScreen />}
      </LazyBoundary>
      <OnFirstOpen open={pendingCreate !== null}>
        <LazyBoundary fallback={null}>
          <NewProjectDialog />
        </LazyBoundary>
      </OnFirstOpen>
      <UnsavedDialogs />
      <OnFirstOpen open={shortcutsOpen}>
        <LazyBoundary fallback={null}>
          <ShortcutsDialog />
        </LazyBoundary>
      </OnFirstOpen>
      <OnFirstOpen open={preferencesOpen}>
        <LazyBoundary fallback={null}>
          <PreferencesDialog />
        </LazyBoundary>
      </OnFirstOpen>
    </>
  );
}
