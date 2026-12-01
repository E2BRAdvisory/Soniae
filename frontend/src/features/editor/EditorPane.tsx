import { lazy, useCallback, type FocusEvent } from "react";
import { LazyBoundary } from "../../app/lazy";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  Snackbar,
  Stack,
  Typography,
} from "@mui/material";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useTreeStore } from "../../stores/treeStore";
import { useUiStore } from "../../stores/uiStore";
import { sceneNumber } from "../navigator/treeOps";
import { ProposalPane } from "../proposal/ProposalPane";
import { StartNotice } from "../proposal/StartNotice";
import { ConflictDialog } from "./ConflictDialog";
import { EditorErrorBoundary } from "./EditorErrorBoundary";
import { FocusBar } from "./FocusBar";
import { BeatBar } from "./BeatBar";
import { SaveStatus } from "./SaveStatus";

// Milkdown is heavy: its own chunk, fetched when the first scene opens.
const MilkdownEditor = lazy(() => import("./MilkdownEditor"));

/** Center panel: the scene editor with save status and live statistics. */
export function EditorPane() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const node = useSceneStore((s) => s.node);
  const loadStatus = useSceneStore((s) => s.loadStatus);
  const loadError = useSceneStore((s) => s.loadError);
  const loadedContent = useSceneStore((s) => s.loadedContent);
  const editorKey = useSceneStore((s) => s.editorKey);
  const notice = useSceneStore((s) => s.notice);
  const locked = useSceneStore((s) => s.locked);
  const hasJob = usePipelineStore((s) => (sceneId ? sceneId in s.byScene : false));
  const saveVersion = useSceneStore((s) => s.saveVersion);
  const dismissNotice = useSceneStore((s) => s.dismissNotice);
  const focusMode = useUiStore((s) => s.focusMode);
  const heading = useSceneHeading();

  const onChange = useCallback(
    (md: string, key: number) => useSceneStore.getState().setContent(md, key),
    [],
  );
  const onReady = useCallback(
    (canonical: string, key: number) => useSceneStore.getState().setBaseline(canonical, key),
    [],
  );
  // Leaving the editor saves right away (focus moving inside it does not).
  const onBlur = useCallback((e: FocusEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as globalThis.Node | null)) return;
    void useSceneStore.getState().flush();
  }, []);

  if (!sceneId) {
    return (
      <Box sx={{ height: "100%", display: "grid", placeItems: "center", p: 3 }}>
        <Typography color="text.secondary">
          Seleziona una scena nel Navigator per iniziare a scrivere.
        </Typography>
        <Notice notice={notice} onClose={dismissNotice} />
      </Box>
    );
  }

  return (
    <Stack sx={{ height: "100%", minHeight: 0 }}>
      {/* Focus mode hides the header and the beat but keeps them mounted (the beat may hold unsaved typing). */}
      <Box hidden={focusMode} sx={{ display: focusMode ? "none" : "block" }}>
        <Stack
          direction="row"
          spacing={2}
          sx={{ alignItems: "center", justifyContent: "space-between", px: 2, py: 1 }}
        >
          <Typography variant="subtitle1" component="h2" noWrap sx={{ minWidth: 0 }}>
            {heading ? `${heading} · ` : ""}
            {node?.title ?? "Scena"}
          </Typography>
          <Stack direction="row" spacing={2} sx={{ alignItems: "center", flexShrink: 0 }}>
            <SaveStatus />
            <Button
              size="small"
              variant="outlined"
              disabled={loadStatus !== "ready"}
              onClick={() => void saveVersion()}
            >
              Salva versione
            </Button>
          </Stack>
        </Stack>
        <Divider />
        <BeatBar />
        <StartNotice sx={{ borderRadius: 0 }} />
      </Box>
      {focusMode && <FocusBar />}

      {/* Side by side when there is room, stacked otherwise (container query). */}
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          gridTemplateRows: hasJob ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
          containerType: "inline-size",
          "@container (min-width: 900px)": hasJob
            ? {
                gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)",
                gridTemplateRows: "minmax(0, 1fr)",
              }
            : {},
        }}
      >
        <Box
          sx={{ minHeight: 0, overflow: "auto", display: "flex", flexDirection: "column" }}
          onBlur={onBlur}
        >
          {hasJob && (
            <Typography
              variant="caption"
              color="text.secondary"
              component="p"
              sx={{ px: 2, pt: 1, m: 0 }}
            >
              La tua bozza (sola lettura)
            </Typography>
          )}
          <Box sx={{ flex: 1, minHeight: 0 }}>
            {loadStatus === "loading" && (
              <Stack direction="row" spacing={1} sx={{ p: 3, alignItems: "center" }}>
                <CircularProgress size={16} />
                <Typography variant="body2">Caricamento della scena…</Typography>
              </Stack>
            )}
            {loadStatus === "error" && (
              <Alert
                severity="error"
                role="alert"
                sx={{ m: 2 }}
                action={
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => void useSceneStore.getState().openScene(sceneId)}
                  >
                    Riprova
                  </Button>
                }
              >
                {loadError}
              </Alert>
            )}
            {loadStatus === "ready" && (
              <EditorErrorBoundary>
                <LazyBoundary
                  fallback={
                    <Stack direction="row" spacing={1} sx={{ p: 3, alignItems: "center" }}>
                      <CircularProgress size={16} />
                      <Typography variant="body2">Caricamento dell'editor…</Typography>
                    </Stack>
                  }
                >
                  <MilkdownEditor
                    key={editorKey}
                    editorKey={editorKey}
                    initialValue={loadedContent}
                    onChange={onChange}
                    onReady={onReady}
                    readOnly={locked}
                  />
                </LazyBoundary>
              </EditorErrorBoundary>
            )}
          </Box>
        </Box>
        {hasJob && sceneId && (
          <Box
            sx={{
              minHeight: 0,
              borderTop: 1,
              borderColor: "divider",
              "@container (min-width: 900px)": { borderTop: 0, borderLeft: 1 },
            }}
          >
            <ProposalPane sceneId={sceneId} />
          </Box>
        )}
      </Box>

      <ConflictDialog />
      <Notice notice={notice} onClose={dismissNotice} />
    </Stack>
  );
}

/** «Capitolo N — Scena M (Revisione vK)»: K is the version of the active revision. */
function useSceneHeading(): string {
  const sceneId = useSceneStore((s) => s.sceneId);
  const activeId = useSceneStore((s) => s.node?.activeRevisionId ?? null);
  const tree = useTreeStore((s) => s.tree);
  const items = useRevisionsStore((s) => s.items);
  const itemsScene = useRevisionsStore((s) => s.sceneId);
  if (!sceneId) return "";
  const number = sceneNumber(tree, sceneId);
  if (!number) return "";
  const active = itemsScene === sceneId && activeId ? items.find((r) => r.id === activeId) : null;
  return `Capitolo ${number.chapter} — Scena ${number.scene}${active ? ` (Revisione v${active.versionNum})` : ""}`;
}

function Notice({
  notice,
  onClose,
}: {
  notice: { id: number; kind: "success" | "error"; text: string } | null;
  onClose: () => void;
}) {
  return (
    <Snackbar
      key={notice?.id}
      open={Boolean(notice)}
      autoHideDuration={notice?.kind === "error" ? 8000 : 3500}
      onClose={(_e, reason) => {
        if (reason !== "clickaway") onClose();
      }}
      anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
    >
      {notice ? (
        <Alert severity={notice.kind} onClose={onClose} variant="filled" role="status">
          {notice.text}
        </Alert>
      ) : undefined}
    </Snackbar>
  );
}
