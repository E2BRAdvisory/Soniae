import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from "@mui/material";
import { SHORTCUT_GROUPS, SHORTCUTS, shortcutLabel, type Shortcut } from "../../lib/shortcuts";
import { useUiStore } from "../../stores/uiStore";

const TITLE_ID = "shortcuts-title";

/** «Scorciatoie da tastiera»: the registry of lib/shortcuts, grouped, with the keys of this platform. */
export function ShortcutsDialog() {
  const open = useUiStore((s) => s.shortcutsOpen);
  const close = useUiStore((s) => s.closeShortcuts);
  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby={TITLE_ID}>
      <DialogTitle id={TITLE_ID}>Scorciatoie da tastiera</DialogTitle>
      <DialogContent dividers>
        {open &&
          SHORTCUT_GROUPS.map((group) => (
            <Box
              key={group}
              component="section"
              aria-labelledby={`shortcut-group-${group}`}
              sx={{ mb: 2 }}
            >
              <Typography
                id={`shortcut-group-${group}`}
                variant="overline"
                component="h3"
                color="text.secondary"
              >
                {group}
              </Typography>
              <Box component="dl" sx={{ m: 0 }}>
                {(SHORTCUTS as readonly Shortcut[])
                  .filter((s) => s.group === group)
                  .map((s) => (
                    <Box
                      key={s.id}
                      sx={{
                        display: "flex",
                        justifyContent: "space-between",
                        gap: 2,
                        py: 0.5,
                        borderBottom: 1,
                        borderColor: "divider",
                      }}
                    >
                      <Typography component="dt" variant="body2">
                        {s.description}
                      </Typography>
                      <Typography
                        component="dd"
                        variant="body2"
                        sx={{ m: 0, flexShrink: 0, textAlign: "right" }}
                      >
                        <Box
                          component="kbd"
                          sx={{
                            fontFamily: "inherit",
                            px: 0.75,
                            py: 0.125,
                            border: 1,
                            borderColor: "divider",
                            borderRadius: 0.75,
                            bgcolor: "action.hover",
                          }}
                        >
                          {shortcutLabel(s.id as Parameters<typeof shortcutLabel>[0])}
                        </Box>
                      </Typography>
                    </Box>
                  ))}
              </Box>
            </Box>
          ))}
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Chiudi</Button>
      </DialogActions>
    </Dialog>
  );
}
