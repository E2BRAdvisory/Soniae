import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  Radio,
  RadioGroup,
  Slider,
  Stack,
  Switch,
  Typography,
} from "@mui/material";
import {
  FONT_SIZE_RANGE,
  THEME_CHOICES,
  WIDTH_RANGE,
  themeChoice,
  useUiPrefsStore,
  type ThemeChoice,
} from "../../stores/uiPrefsStore";
import { useUiStore } from "../../stores/uiStore";

const TITLE_ID = "preferences-title";

const THEME_LABEL: Record<ThemeChoice, string> = {
  system: "Come il sistema",
  light: "Chiaro",
  dark: "Scuro",
};

const SAMPLE =
  "Il vento aveva smesso da ore, e nella casa sul molo si sentiva solo il respiro lento del mare. Marta posò la tazza sul davanzale e aspettò.";

/**
 * «Preferenze» of the interface (FR-04.1): theme, text size, column width and typewriter mode.
 * Every change shows at once (the preview below is the editor text) and is saved by the backend,
 * which tells both windows; a refused save puts the previous value back and says why.
 */
export function PreferencesDialog() {
  const open = useUiStore((s) => s.preferencesOpen);
  const close = useUiStore((s) => s.closePreferences);
  const prefs = useUiPrefsStore((s) => s.prefs);
  const error = useUiPrefsStore((s) => s.error);
  const preview = useUiPrefsStore((s) => s.preview);
  const save = useUiPrefsStore((s) => s.save);
  const clearError = useUiPrefsStore((s) => s.clearError);

  return (
    <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby={TITLE_ID}>
      <DialogTitle id={TITLE_ID}>Preferenze</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={3}>
          {error && (
            <Alert severity="error" role="alert" onClose={clearError}>
              {error}
            </Alert>
          )}

          <FormControl component="fieldset">
            <FormLabel component="legend">Tema</FormLabel>
            <RadioGroup
              row
              name="theme"
              value={themeChoice(prefs.theme)}
              onChange={(_e, value) => void save({ theme: value })}
            >
              {THEME_CHOICES.map((t) => (
                <FormControlLabel key={t} value={t} control={<Radio />} label={THEME_LABEL[t]} />
              ))}
            </RadioGroup>
          </FormControl>

          <Box>
            <Typography id="pref-font-size" variant="body2" gutterBottom>
              Dimensione del testo: {prefs.editorFontSize} px
            </Typography>
            <Slider
              aria-labelledby="pref-font-size"
              getAriaValueText={(v) => `${v} px`}
              value={prefs.editorFontSize}
              {...FONT_SIZE_RANGE}
              marks
              onChange={(_e, v) => preview({ editorFontSize: v as number })}
              onChangeCommitted={(_e, v) => void save({ editorFontSize: v as number })}
            />
          </Box>

          <Box>
            <Typography id="pref-width" variant="body2" gutterBottom>
              Larghezza della colonna: {prefs.editorWidth} px
            </Typography>
            <Slider
              aria-labelledby="pref-width"
              getAriaValueText={(v) => `${v} px`}
              value={prefs.editorWidth}
              {...WIDTH_RANGE}
              onChange={(_e, v) => preview({ editorWidth: v as number })}
              onChangeCommitted={(_e, v) => void save({ editorWidth: v as number })}
            />
          </Box>

          <Box>
            <FormControlLabel
              control={
                <Switch
                  checked={prefs.typewriter}
                  onChange={(_e, checked) => void save({ typewriter: checked })}
                />
              }
              label="Macchina da scrivere"
            />
            <FormHelperText sx={{ mt: -0.5, ml: 0 }}>
              La riga in cui scrivi resta circa a metà altezza dell'editor.
            </FormHelperText>
          </Box>

          <Box component="section" aria-labelledby="pref-preview">
            <Typography id="pref-preview" variant="overline" component="h3" color="text.secondary">
              Anteprima
            </Typography>
            <Box
              lang="it"
              sx={{
                border: 1,
                borderColor: "divider",
                borderRadius: 1,
                p: 2,
                overflow: "hidden",
                bgcolor: "background.paper",
              }}
            >
              <Typography
                component="p"
                sx={{
                  m: 0,
                  mx: "auto",
                  // The dialog is narrower than the column: show the width as a share of the widest one.
                  width: `${Math.round((prefs.editorWidth / WIDTH_RANGE.max) * 100)}%`,
                  fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif',
                  fontSize: prefs.editorFontSize,
                  lineHeight: 1.7,
                }}
              >
                {SAMPLE}
              </Typography>
            </Box>
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close}>Chiudi</Button>
      </DialogActions>
    </Dialog>
  );
}
