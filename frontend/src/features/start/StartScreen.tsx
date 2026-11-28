import {
  Alert,
  Box,
  Button,
  CircularProgress,
  List,
  ListItem,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { useProjectStore } from "../../stores/projectStore";

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "long", year: "numeric" });
}

/** Shown when no project is open: recent projects, new and open. */
export function StartScreen() {
  const recent = useProjectStore((s) => s.recent);
  const loading = useProjectStore((s) => s.recentLoading);
  const busy = useProjectStore((s) => s.busy);
  const openPath = useProjectStore((s) => s.openPath);
  const openWithDialog = useProjectStore((s) => s.openWithDialog);
  const beginCreate = useProjectStore((s) => s.beginCreate);
  const removeRecent = useProjectStore((s) => s.removeRecent);

  return (
    <Box component="main" sx={{ minHeight: "100vh", display: "grid", placeItems: "center", p: 4 }}>
      <Paper variant="outlined" sx={{ p: 4, width: "100%", maxWidth: 640 }}>
        <Stack spacing={3}>
          <Box>
            <Typography variant="h4" component="h1">
              Soniae
            </Typography>
            <Typography color="text.secondary">
              Studio editoriale local-first per opere narrative.
            </Typography>
          </Box>

          <Stack direction="row" spacing={1.5}>
            <Button variant="contained" disabled={busy} onClick={() => void beginCreate()}>
              Nuovo progetto
            </Button>
            <Button variant="outlined" disabled={busy} onClick={() => void openWithDialog()}>
              Apri progetto
            </Button>
          </Stack>

          <Box component="section" aria-labelledby="recent-heading">
            <Typography id="recent-heading" variant="h6" component="h2" gutterBottom>
              Progetti recenti
            </Typography>
            {loading && recent.length === 0 ? (
              <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
                <CircularProgress size={16} />
                <Typography variant="body2">Caricamento…</Typography>
              </Stack>
            ) : recent.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                Nessun progetto recente.
              </Typography>
            ) : (
              <List dense disablePadding>
                {recent.map((r) => (
                  <ListItem
                    key={r.path}
                    disablePadding
                    secondaryAction={
                      r.exists ? undefined : (
                        <Button
                          size="small"
                          color="warning"
                          aria-label={`Rimuovi «${r.title}» dall'elenco`}
                          onClick={() => void removeRecent(r.path)}
                        >
                          Rimuovi
                        </Button>
                      )
                    }
                  >
                    <ListItemButton
                      disabled={!r.exists || busy}
                      onClick={() => void openPath(r.path)}
                      sx={{ borderRadius: 1, pr: r.exists ? 2 : 12 }}
                    >
                      <ListItemText
                        primary={r.title}
                        secondary={
                          <>
                            <Box component="span" sx={{ display: "block", wordBreak: "break-all" }}>
                              {r.path}
                            </Box>
                            {r.exists
                              ? formatDate(r.openedAt)
                              : "File non trovato: spostato o eliminato"}
                          </>
                        }
                        slotProps={{ secondary: { component: "div" } }}
                      />
                    </ListItemButton>
                  </ListItem>
                ))}
              </List>
            )}
          </Box>
        </Stack>
      </Paper>
    </Box>
  );
}

/** Inline error used by the start screen and the workspace. */
export function ProjectErrorAlert({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <Alert severity="error" onClose={onClose} role="alert">
      {message}
    </Alert>
  );
}
