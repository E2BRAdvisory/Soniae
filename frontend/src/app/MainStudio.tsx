import { useEffect, type ReactNode } from "react";
import { Box } from "@mui/material";
import { BibleView } from "../features/bible/BibleView";
import { ProjectView } from "../features/project/ProjectView";
import { EditorPane } from "../features/editor/EditorPane";
import { StatusBar } from "../features/editor/StatusBar";
import { Inspector } from "../features/inspector/Inspector";
import { Navigator } from "../features/navigator/Navigator";
import { NewProjectDialog } from "../features/start/NewProjectDialog";
import { UnsavedDialogs } from "../features/unsaved/UnsavedDialogs";
import { ProjectErrorAlert, StartScreen } from "../features/start/StartScreen";
import { useBibleStore } from "../stores/bibleStore";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore, type StudioView } from "../stores/uiStore";
import { TopBar } from "./TopBar";
import { VIEW_TABS } from "./views";
import { useMainStudioEvents } from "./useMainStudioEvents";
import { usePipelineEvents } from "./usePipelineEvents";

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
      <UnsavedDialogs />
    </>
  );
}

function Workspace() {
  const focusMode = useUiStore((s) => s.focusMode);
  const view = useUiStore((s) => s.view);
  const visited = useUiStore((s) => s.visited);
  const manuscript = view === "manuscript";
  const navigatorOpen = useUiStore((s) => s.navigatorOpen) && !focusMode && manuscript;
  const inspectorOpen = useUiStore((s) => s.inspectorOpen) && !focusMode && manuscript;
  const loadBible = useBibleStore((s) => s.load);
  usePipelineEvents();

  // The workspace is remounted for every project (key=generation): this loads the
  // entries of the new project; the Inspector tags need them in every view.
  useEffect(() => {
    void loadBible();
  }, [loadBible]);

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
        {/* Panels and views stay mounted when hidden: their state (open scene, tree, drafts) survives. */}
        <Box
          component="nav"
          aria-label="Navigator"
          hidden={!navigatorOpen}
          sx={{
            gridColumn: 1,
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
          aria-label={
            manuscript ? "Editor" : (VIEW_TABS.find((t) => t.value === view)?.label ?? "Editor")
          }
          sx={{ gridColumn: 2, minWidth: 0, minHeight: 0, bgcolor: "background.paper" }}
        >
          <ViewPanel view="manuscript" active={manuscript}>
            <EditorPane />
          </ViewPanel>
          {visited.bible && (
            <ViewPanel view="bible" active={view === "bible"}>
              <BibleView />
            </ViewPanel>
          )}
          {visited.project && (
            <ViewPanel view="project" active={view === "project"}>
              <ProjectView />
            </ViewPanel>
          )}
        </Box>
        <Box
          component="aside"
          aria-label="Inspector"
          hidden={!inspectorOpen}
          sx={{
            gridColumn: 3,
            borderLeft: inspectorOpen ? 1 : 0,
            borderColor: "divider",
            overflow: "auto",
            minHeight: 0,
            display: inspectorOpen ? "block" : "none",
          }}
        >
          <Inspector />
        </Box>
      </Box>
      <StatusBar />
    </Box>
  );
}

function ViewPanel({
  view,
  active,
  children,
}: {
  view: StudioView;
  active: boolean;
  children: ReactNode;
}) {
  return (
    <Box
      role="tabpanel"
      id={`view-panel-${view}`}
      aria-labelledby={`view-tab-${view}`}
      hidden={!active}
      sx={{ height: "100%", minHeight: 0, display: active ? "block" : "none" }}
    >
      {children}
    </Box>
  );
}
