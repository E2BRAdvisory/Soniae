import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import { ariaKeyShortcuts, withShortcut } from "../../lib/shortcuts";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useSceneStore } from "../../stores/sceneStore";
import { useStatsStore } from "../../stores/statsStore";
import { useUiStore } from "../../stores/uiStore";

const nf = new Intl.NumberFormat("it-IT");

/**
 * Small bar of the Focus mode, top right: «Esci da Focus» and the word count. It appears while the
 * mouse is over its corner or the keyboard focus is inside it (it is the first stop of the Tab
 * order). What the hidden bars would have told stays visible: an autosave error and the reason
 * why «Genera» did not start keep the bar open.
 */
export function FocusBar() {
  const words = useStatsStore((s) => s.words);
  const sceneId = useSceneStore((s) => s.sceneId);
  const saveStatus = useSceneStore((s) => s.saveStatus);
  const saveError = useSceneStore((s) => s.saveError);
  const conflict = useSceneStore((s) => s.conflict);
  const flush = useSceneStore((s) => s.flush);
  const notice = usePipelineStore((s) => s.startNotice);
  const clearNotice = usePipelineStore((s) => s.clearStartNotice);
  const setFocusMode = useUiStore((s) => s.setFocusMode);
  const startNotice = notice && notice.sceneId === sceneId ? notice : null;
  const saveFailed = saveStatus === "error";
  const pinned = saveFailed || startNotice !== null;

  return (
    <Box
      role="region"
      aria-label="Modalità Focus"
      sx={{
        position: "fixed",
        top: 0,
        right: 0,
        zIndex: "appBar",
        p: 1,
        maxWidth: "min(480px, 100vw)",
        opacity: pinned ? 1 : 0,
        "&:hover, &:focus-within": { opacity: 1 },
        "@media (prefers-reduced-motion: no-preference)": { transition: "opacity 150ms ease" },
      }}
    >
      <Stack
        spacing={1}
        sx={{
          p: 1,
          border: 1,
          borderColor: "divider",
          borderRadius: 1,
          bgcolor: "background.paper",
          boxShadow: 2,
        }}
      >
        <Stack direction="row" spacing={2} sx={{ alignItems: "center" }}>
          <Typography variant="caption" color="text.secondary">
            {nf.format(words)} {words === 1 ? "parola" : "parole"}
          </Typography>
          <Button
            size="small"
            variant="outlined"
            aria-keyshortcuts={`Escape ${ariaKeyShortcuts("toggleFocus") ?? ""}`.trim()}
            title={withShortcut("Esci dalla modalità Focus", "toggleFocus")}
            onClick={() => setFocusMode(false)}
          >
            Esci da Focus
          </Button>
        </Stack>
        {saveFailed && (
          <Alert
            severity="error"
            role="alert"
            action={
              !conflict ? (
                <Button color="inherit" size="small" onClick={() => void flush()}>
                  Riprova
                </Button>
              ) : undefined
            }
          >
            Salvataggio non riuscito{saveError ? `: ${saveError}` : ""}
          </Alert>
        )}
        {startNotice && (
          <Alert severity="warning" role="alert" onClose={clearNotice}>
            {startNotice.text}
          </Alert>
        )}
      </Stack>
    </Box>
  );
}
