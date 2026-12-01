import { lazy, useEffect, type ReactNode } from "react";
import { Box } from "@mui/material";
import { EditorPane } from "../features/editor/EditorPane";
import { StatusBar } from "../features/editor/StatusBar";
import { Inspector } from "../features/inspector/Inspector";
import { Navigator } from "../features/navigator/Navigator";
import { useBibleStore } from "../stores/bibleStore";
import { useExportStore } from "../stores/exportStore";
import { useRevisionsStore } from "../stores/revisionsStore";
import { useSearchStore } from "../stores/searchStore";
import { useUiStore, type StudioView } from "../stores/uiStore";
import { TopBar } from "./TopBar";
import { VIEW_TABS } from "./views";
import { usePipelineEvents } from "./usePipelineEvents";
import { FocusAnnouncer } from "./FocusAnnouncer";
import { useFocusMode } from "./focusMode";
import { LazyBoundary, LoadingFallback, OnFirstOpen } from "./lazy";

// Not needed for the first paint: the views download on their first visit, the dialogs on
// their first opening (the revision dialogs bring the diff engine with them).
const BibleView = lazy(() =>
  import("../features/bible/BibleView").then((m) => ({ default: m.BibleView })),
);
const ProjectView = lazy(() =>
  import("../features/project/ProjectView").then((m) => ({ default: m.ProjectView })),
);
const SearchDialog = lazy(() =>
  import("../features/search/SearchDialog").then((m) => ({ default: m.SearchDialog })),
);
const ExportDialog = lazy(() =>
  import("../features/export/ExportDialog").then((m) => ({ default: m.ExportDialog })),
);
const RevisionDialogs = lazy(() =>
  import("../features/inspector/RevisionDialogs").then((m) => ({ default: m.RevisionDialogs })),
);

const NAVIGATOR_WIDTH = 300;
const INSPECTOR_WIDTH = 320;

/** Dialogs of the workspace, each downloaded the first time it opens. */
function WorkspaceDialogs() {
  const searchOpen = useSearchStore((s) => s.open);
  const exportOpen = useExportStore((s) => s.open);
  const revisionDialog = useRevisionsStore((s) => s.dialog !== null);
  return (
    <>
      <OnFirstOpen open={searchOpen}>
        <LazyBoundary fallback={null}>
          <SearchDialog />
        </LazyBoundary>
      </OnFirstOpen>
      <OnFirstOpen open={exportOpen}>
        <LazyBoundary fallback={null}>
          <ExportDialog />
        </LazyBoundary>
      </OnFirstOpen>
      <OnFirstOpen open={revisionDialog}>
        <LazyBoundary fallback={null}>
          <RevisionDialogs />
        </LazyBoundary>
      </OnFirstOpen>
    </>
  );
}

/** The three panels of the Main Studio window for an open project. */
export function Workspace() {
  const focusMode = useUiStore((s) => s.focusMode);
  const view = useUiStore((s) => s.view);
  const visited = useUiStore((s) => s.visited);
  const manuscript = view === "manuscript";
  const navigatorOpen = useUiStore((s) => s.navigatorOpen) && !focusMode && manuscript;
  const inspectorOpen = useUiStore((s) => s.inspectorOpen) && !focusMode && manuscript;
  const loadBible = useBibleStore((s) => s.load);
  usePipelineEvents();
  useFocusMode();

  // The workspace is remounted for every project (key=generation): this loads the
  // entries of the new project; the Inspector tags need them in every view.
  useEffect(() => {
    void loadBible();
  }, [loadBible]);

  return (
    <Box sx={{ height: "100vh", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Focus mode hides the bars but keeps them mounted: their state and timers survive. */}
      <Box hidden={focusMode} sx={{ display: focusMode ? "none" : "block" }}>
        <TopBar />
      </Box>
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
          id="main-content"
          tabIndex={-1}
          aria-label={
            manuscript ? "Editor" : (VIEW_TABS.find((t) => t.value === view)?.label ?? "Editor")
          }
          sx={{
            gridColumn: 2,
            minWidth: 0,
            minHeight: 0,
            bgcolor: "background.paper",
            outline: "none",
          }}
        >
          <ViewPanel view="manuscript" active={manuscript}>
            <EditorPane />
          </ViewPanel>
          {visited.bible && (
            <ViewPanel view="bible" active={view === "bible"}>
              <LazyBoundary fallback={<LoadingFallback />}>
                <BibleView />
              </LazyBoundary>
            </ViewPanel>
          )}
          {visited.project && (
            <ViewPanel view="project" active={view === "project"}>
              <LazyBoundary fallback={<LoadingFallback />}>
                <ProjectView />
              </LazyBoundary>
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
      <Box hidden={focusMode} sx={{ display: focusMode ? "none" : "block" }}>
        <StatusBar />
      </Box>
      <FocusAnnouncer />
      <WorkspaceDialogs />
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
