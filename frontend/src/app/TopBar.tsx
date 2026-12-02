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
import {
  FocusIcon,
  KeyboardIcon,
  SearchIcon,
  SettingsIcon,
  ViewSidebarIcon,
} from "../features/navigator/icons";
import { ariaKeyShortcuts, withShortcut } from "../lib/shortcuts";
import { useExportStore } from "../stores/exportStore";
import { useProjectStore } from "../stores/projectStore";
import { useRevisionsStore } from "../stores/revisionsStore";
import { useSceneStore } from "../stores/sceneStore";
import { useSearchStore } from "../stores/searchStore";
import { useUiStore, type StudioView } from "../stores/uiStore";
import { FOCUS_TOGGLE_ID, toggleFocusMode } from "./focusMode";
import { VIEW_TABS } from "./views";
import { SoniaeMark } from "../brand/SoniaeMark";
import { switchView } from "./viewActions";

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
  const openPreferences = useUiStore((s) => s.openPreferences);
  const openShortcuts = useUiStore((s) => s.openShortcuts);
  const sceneId = useSceneStore((s) => s.sceneId);
  const canFocus = view === "manuscript" && sceneId !== null;
  const revisions = useRevisionsStore((s) => s.items);
  const revisionsScene = useRevisionsStore((s) => s.sceneId);
  const openCompare = useRevisionsStore((s) => s.openCompare);
  const openSearch = useSearchStore((s) => s.openDialog);
  const openExport = useExportStore((s) => s.openDialog);
  // Items are newest first: compare the last two versions (the previous against the latest).
  const canCompare = !!sceneId && revisionsScene === sceneId && revisions.length >= 2;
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
        <Tooltip
          title={withShortcut(
            navigatorOpen ? "Nascondi Navigator" : "Mostra Navigator",
            "toggleNavigator",
          )}
        >
          <span>
            <IconButton
              size="small"
              aria-label={navigatorOpen ? "Nascondi Navigator" : "Mostra Navigator"}
              aria-pressed={navigatorOpen}
              aria-keyshortcuts={ariaKeyShortcuts("toggleNavigator")}
              disabled={focusMode || !panelsAvailable}
              onClick={toggleNavigator}
            >
              <ViewSidebarIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <SoniaeMark size={22} />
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
        <Tooltip title={withShortcut("Cerca nel manoscritto", "search")}>
          <IconButton
            size="small"
            aria-label="Cerca nel manoscritto"
            aria-keyshortcuts={ariaKeyShortcuts("search")}
            onClick={openSearch}
          >
            <SearchIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip
          title={
            canCompare
              ? "Confronta le ultime due versioni della scena"
              : "Apri una scena con almeno due versioni"
          }
        >
          <span>
            <Button
              size="small"
              disabled={!canCompare}
              onClick={() => openCompare(revisions[1].id, revisions[0].id)}
            >
              Diff v1/v2
            </Button>
          </span>
        </Tooltip>
        <Tooltip title={withShortcut("Esporta il manoscritto in Markdown, DOCX o EPUB", "export")}>
          <Button
            size="small"
            aria-label="Export"
            aria-keyshortcuts={ariaKeyShortcuts("export")}
            onClick={openExport}
          >
            Export
          </Button>
        </Tooltip>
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
        <Tooltip
          title={
            canFocus || focusMode
              ? withShortcut(
                  focusMode ? "Esci dalla modalità Focus" : "Modalità Focus: solo il testo",
                  "toggleFocus",
                )
              : "Apri una scena per usare la modalità Focus"
          }
        >
          <span>
            <Button
              id={FOCUS_TOGGLE_ID}
              size="small"
              variant={focusMode ? "contained" : "text"}
              startIcon={<FocusIcon fontSize="small" />}
              aria-pressed={focusMode}
              aria-keyshortcuts={ariaKeyShortcuts("toggleFocus")}
              disabled={!canFocus && !focusMode}
              onClick={() => toggleFocusMode()}
            >
              {focusMode ? "Esci da Focus" : "Focus"}
            </Button>
          </span>
        </Tooltip>
        <Button size="small" variant="outlined" onClick={() => void openMatrix()}>
          Model Matrix
        </Button>
        <Button size="small" disabled={busy} onClick={() => void closeProject()}>
          Chiudi progetto
        </Button>
        <Tooltip title="Preferenze dell'interfaccia">
          <IconButton size="small" aria-label="Preferenze" onClick={openPreferences}>
            <SettingsIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={withShortcut("Scorciatoie da tastiera", "shortcuts")}>
          <IconButton
            size="small"
            aria-label="Scorciatoie da tastiera"
            aria-keyshortcuts={ariaKeyShortcuts("shortcuts")}
            onClick={openShortcuts}
          >
            <KeyboardIcon fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip
          title={withShortcut(
            inspectorOpen ? "Nascondi Inspector" : "Mostra Inspector",
            "toggleInspector",
          )}
        >
          <span>
            <IconButton
              size="small"
              aria-label={inspectorOpen ? "Nascondi Inspector" : "Mostra Inspector"}
              aria-pressed={inspectorOpen}
              aria-keyshortcuts={ariaKeyShortcuts("toggleInspector")}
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
