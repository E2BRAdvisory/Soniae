import { useState } from "react";
import { Alert, Box, Button, IconButton, Stack, Tooltip, Typography } from "@mui/material";
import { AppService } from "../lib/backend";
import { userMessage } from "../lib/errors";
import { FocusIcon, ViewSidebarIcon } from "../features/navigator/icons";
import { useProjectStore } from "../stores/projectStore";
import { useUiStore } from "../stores/uiStore";

/** Top bar: project title, panel toggles, focus mode and the Model Matrix window. */
export function TopBar() {
  const title = useProjectStore((s) => s.project?.title ?? "");
  const closeProject = useProjectStore((s) => s.closeProject);
  const busy = useProjectStore((s) => s.busy);
  const focusMode = useUiStore((s) => s.focusMode);
  const navigatorOpen = useUiStore((s) => s.navigatorOpen);
  const inspectorOpen = useUiStore((s) => s.inspectorOpen);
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
              disabled={focusMode}
              onClick={toggleNavigator}
            >
              <ViewSidebarIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Typography variant="subtitle1" component="h1" noWrap sx={{ flex: 1, minWidth: 0 }}>
          {title}
        </Typography>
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
              disabled={focusMode}
              onClick={toggleInspector}
              sx={{ transform: "scaleX(-1)" }}
            >
              <ViewSidebarIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      </Stack>
      {matrixError && (
        <Alert severity="error" onClose={() => setMatrixError(null)} role="alert">
          {matrixError}
        </Alert>
      )}
    </Box>
  );
}
