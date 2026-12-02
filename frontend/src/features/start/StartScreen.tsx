import {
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
import { BrandBands } from "../../brand/BrandBands";
import { BRAND, BRAND_INK, PAYOFF, PAYOFF_EXTENDED } from "../../brand/brand";
import { SoniaeMark } from "../../brand/SoniaeMark";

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
    <Box
      component="main"
      sx={{
        position: "relative",
        overflow: "hidden",
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        p: 4,
      }}
    >
      <BrandBands />
      <Paper variant="outlined" sx={{ position: "relative", p: 4, width: "100%", maxWidth: 640 }}>
        <Stack spacing={3}>
          <Stack direction="row" spacing={2.5} sx={{ alignItems: "center" }}>
            <SoniaeMark size={72} />
            <Box sx={{ minWidth: 0 }}>
              <Typography
                variant="h4"
                component="h1"
                sx={{
                  fontFamily: "inherit",
                  fontWeight: 650,
                  letterSpacing: "-0.01em",
                  lineHeight: 1.1,
                }}
              >
                Soniae
              </Typography>
              <Typography
                lang="en"
                // Amber, as in the banner: the darker ink on light, the brand amber on navy.
                sx={(t) => ({
                  color: BRAND_INK.amber,
                  fontWeight: 500,
                  ...t.applyStyles("dark", { color: BRAND.amber }),
                })}
              >
                {PAYOFF}
              </Typography>
            </Box>
          </Stack>
          <Box>
            <Typography
              lang="en"
              sx={{
                fontFamily: (t) => t.typography.h1.fontFamily,
                fontStyle: "italic",
                fontSize: "1.15rem",
              }}
            >
              {PAYOFF_EXTENDED}
            </Typography>
            <Typography variant="body2" color="text.secondary">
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
