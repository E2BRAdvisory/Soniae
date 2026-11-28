import { Box } from "@mui/material";
import { EditorPane } from "../features/editor/EditorPane";
import { InspectorPlaceholder } from "../features/inspector/InspectorPlaceholder";
import { Navigator } from "../features/navigator/Navigator";
import { NewProjectDialog } from "../features/start/NewProjectDialog";
import { ProjectErrorAlert, StartScreen } from "../features/start/StartScreen";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore } from "../stores/uiStore";
import { TopBar } from "./TopBar";
import { useMainStudioEvents } from "./useMainStudioEvents";

const NAVIGATOR_WIDTH = 300;
const INSPECTOR_WIDTH = 320;

/** Main Studio window: start screen without a project, three panels with one. */
export function MainStudio() {
  useMainStudioEvents();
  const booted = useProjectStore((s) => s.booted);
  const project = useProjectStore((s) => s.project);
  const generation = useProjectStore((s) => s.generation);
  const error = useProjectStore((s) => s.error);
  const pendingCreate = useProjectStore((s) => s.pendingCreate);
  const clearError = useProjectStore((s) => s.clearError);

  if (!booted) return null;

  return (
    <>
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
          <ProjectErrorAlert message={error} onClose={clearError} />
        </Box>
      )}
      {project ? <Workspace key={generation} /> : <StartScreen />}
      <NewProjectDialog />
    </>
  );
}

function Workspace() {
  const focusMode = useUiStore((s) => s.focusMode);
  const navigatorOpen = useUiStore((s) => s.navigatorOpen) && !focusMode;
  const inspectorOpen = useUiStore((s) => s.inspectorOpen) && !focusMode;

  return (
    <Box sx={{ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <TopBar />
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: `${navigatorOpen ? NAVIGATOR_WIDTH : 0}px minmax(0, 1fr) ${inspectorOpen ? INSPECTOR_WIDTH : 0}px`,
        }}
      >
        {/* Panels stay mounted when hidden: their state (open scene, tree) survives. */}
        <Box
          component="nav"
          aria-label="Navigator"
          hidden={!navigatorOpen}
          sx={{
            borderRight: navigatorOpen ? 1 : 0,
            borderColor: "divider",
            overflow: "hidden",
            minHeight: 0,
            display: navigatorOpen ? "block" : "none",
          }}
        >
          <Navigator />
        </Box>
        <Box
          component="main"
          aria-label="Editor"
          sx={{ minWidth: 0, minHeight: 0, bgcolor: "background.paper" }}
        >
          <EditorPane />
        </Box>
        <Box
          component="aside"
          aria-label="Inspector"
          hidden={!inspectorOpen}
          sx={{
            borderLeft: inspectorOpen ? 1 : 0,
            borderColor: "divider",
            overflow: "auto",
            minHeight: 0,
            display: inspectorOpen ? "block" : "none",
          }}
        >
          <InspectorPlaceholder />
        </Box>
      </Box>
    </Box>
  );
}
