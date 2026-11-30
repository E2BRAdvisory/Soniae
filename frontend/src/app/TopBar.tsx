import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  IconButton,
  Stack,
  Tab,
  Tabs,
  Tooltip,
  Typography,
} from "@mui/material";
import { AppService } from "../lib/backend";
import { userMessage } from "../lib/errors";
import { projectFileName } from "../lib/format";
import { FocusIcon, ViewSidebarIcon } from "../features/navigator/icons";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore, type StudioView } from "../stores/uiStore";
import { VIEW_TABS } from "./views";
import { switchView } from "./viewActions";

/** Actions shown ahead of their milestone: visible but disabled, the tooltip says when (ADR 0017). */
const UPCOMING_ACTIONS = [
  { label: "Diff v1/v2", milestone: "M6" },
  { label: "Export", milestone: "M9" },
] as const;

/** Top bar: project file, panel toggles, focus mode and the Model Matrix window. */
export function TopBar() {
  const title = useProjectStore((s) => s.project?.title ?? "");
  const path = useProjectStore((s) => s.project?.path ?? "");
  const fileName = path ? projectFileName(path) : title;
  const closeProject = useProjectStore((s) => s.closeProject);
  const busy = useProjectStore((s) => s.busy);
  const focusMode = useUiStore((s) => s.focusMode);
  const navigatorOpen = useUiStore((s) => s.navigatorOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
  const view = useUiStore((s) => s.view);
  const viewError = useUiStore((s) => s.viewError);
  const setViewError = useUiStore((s) => s.setViewError);
  const panelsAvailable = view === "manuscript";
  const toggleNavigator = useUiStore((s) => s.toggleNavigator);
  const toggleInspector = useUiStore((s) => s.toggleInspector);
  const toggleFocus = useUiStore((s) => s.toggleFocus);
  const [matrixError, setMatrixError] = useState<string | null>(null);

  const openMatrix = async () => {
    setMatrixError(null);
    try {
      await AppService.OpenModelMatrix();
    } catch (err) {
      setMatrixError(userMessage(err));
    }
  };

  return (
    <Box component="header" sx={{ borderBottom: 1, borderColor: "divider" }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", px: 1.5, py: 0.75 }}>
        <Tooltip title={navigatorOpen ? "Nascondi Navigator" : "Mostra Navigator"}>
          <span>
            <IconButton
              size="small"
              aria-label={navigatorOpen ? "Nascondi Navigator" : "Mostra Navigator"}
              aria-pressed={navigatorOpen}
              disabled={focusMode || !panelsAvailable}
              onClick={toggleNavigator}
            >
              <ViewSidebarIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Stack direction="row" spacing={1} sx={{ flex: 1, minWidth: 0, alignItems: "baseline" }}>
          <Typography
            variant="subtitle1"
            component="h1"
            noWrap
            sx={{ flexShrink: 0, maxWidth: "60%" }}
          >
            Progetto: {fileName}
          </Typography>
          {title && title !== fileName && (
            <Typography variant="body2" color="text.secondary" noWrap>
              {title}
            </Typography>
          )}
        </Stack>
        {UPCOMING_ACTIONS.map((a) => (
          <Tooltip key={a.label} title={`Disponibile con ${a.milestone}`}>
            <span>
              <Button size="small" disabled>
                {a.label}
              </Button>
            </span>
          </Tooltip>
        ))}
        <Tabs
          value={view}
          onChange={(_e, next: StudioView) => void switchView(next)}
          aria-label="Vista"
          sx={{ minHeight: 36, "& .MuiTab-root": { minHeight: 36, py: 0 } }}
        >
          {VIEW_TABS.map((t) => (
            <Tab
              key={t.value}
              value={t.value}
              label={t.label}
              id={`view-tab-${t.value}`}
              aria-controls={`view-panel-${t.value}`}
            />
          ))}
        </Tabs>
        <Button
          size="small"
          variant={focusMode ? "contained" : "text"}
          startIcon={<FocusIcon fontSize="small" />}
          aria-pressed={focusMode}
          onClick={toggleFocus}
        >
          {focusMode ? "Esci da Focus" : "Focus"}
        </Button>
        <Button size="small" variant="outlined" onClick={() => void openMatrix()}>
          Model Matrix
        </Button>
        <Button size="small" disabled={busy} onClick={() => void closeProject()}>
          Chiudi progetto
        </Button>
        <Tooltip title={inspectorOpen ? "Nascondi Inspector" : "Mostra Inspector"}>
          <span>
            <IconButton
              size="small"
              aria-label={inspectorOpen ? "Nascondi Inspector" : "Mostra Inspector"}
              aria-pressed={inspectorOpen}
              disabled={focusMode || !panelsAvailable}
              onClick={toggleInspector}
              sx={{ transform: "scaleX(-1)" }}
            >
              <ViewSidebarIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
      {viewError && (
        <Alert severity="warning" onClose={() => setViewError(null)} role="alert">
          {viewError}
        </Alert>
      )}
      {matrixError && (
        <Alert severity="error" onClose={() => setMatrixError(null)} role="alert">
          {matrixError}
        </Alert>
      )}
    </Box>
  );
}
