/**
 * «Esporta manoscritto» (FR-04.3): format, scene states, titles, title page fields and the
 * destination file. The path can be typed because the native save dialog does not exist in the
 * browser build. The outcome stays in the dialog until it is closed.
 */
import type { FormEvent } from "react";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
} from "@mui/material";
import { formatBytes, projectFileName } from "../../lib/format";
import {
  EXPORT_FORMATS,
  EXPORT_STATUSES,
  useExportStore,
  type ExportFormat,
} from "../../stores/exportStore";

const TITLE_ID = "export-title";
const OVERWRITE_TITLE_ID = "export-overwrite-title";
const OVERWRITE_DESC_ID = "export-overwrite-desc";

export function ExportDialog() {
  const open = useExportStore((s) => s.open);
  const format = useExportStore((s) => s.format);
  const path = useExportStore((s) => s.path);
  const statuses = useExportStore((s) => s.statuses);
  const includeSceneTitles = useExportStore((s) => s.includeSceneTitles);
  const includeActTitles = useExportStore((s) => s.includeActTitles);
  const author = useExportStore((s) => s.author);
  const subtitle = useExportStore((s) => s.subtitle);
  const phase = useExportStore((s) => s.phase);
  const result = useExportStore((s) => s.result);
  const error = useExportStore((s) => s.error);
  const close = useExportStore((s) => s.closeDialog);
  const setFormat = useExportStore((s) => s.setFormat);
  const setPath = useExportStore((s) => s.setPath);
  const toggleStatus = useExportStore((s) => s.toggleStatus);
  const setSceneTitles = useExportStore((s) => s.setIncludeSceneTitles);
  const setActTitles = useExportStore((s) => s.setIncludeActTitles);
  const setAuthor = useExportStore((s) => s.setAuthor);
  const setSubtitle = useExportStore((s) => s.setSubtitle);
  const choosePath = useExportStore((s) => s.choosePath);
  const run = useExportStore((s) => s.run);
  const overwritePending = useExportStore((s) => s.overwritePending);
  const confirmOverwrite = useExportStore((s) => s.confirmOverwrite);
  const cancelOverwrite = useExportStore((s) => s.cancelOverwrite);

  const exporting = phase === "exporting";
  const noStatus = statuses.length === 0;
  const canExport = !exporting && !noStatus && path.trim() !== "";

  return (
    <>
      <Dialog
        open={open}
        onClose={close}
        fullWidth
        maxWidth="sm"
        aria-labelledby={TITLE_ID}
        // The form is the Enter key of the text fields: it exports, it never reloads the page.
        slotProps={{
          paper: {
            component: "form",
            onSubmit: (e: FormEvent) => {
              e.preventDefault();
              if (canExport) void run();
            },
          } as object,
        }}
      >
        <DialogTitle id={TITLE_ID}>Esporta manoscritto</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2.5}>
            {error && (
              <Alert severity="error" role="alert">
                {error}
              </Alert>
            )}
            {result && (
              <Alert severity="success" role="status">
                Esportato in <strong>{result.path}</strong>: {result.words} parole, {result.scenes}{" "}
                scene, {result.chapters} capitoli, {formatBytes(result.bytes)}.
              </Alert>
            )}

            <FormControl component="fieldset" disabled={exporting}>
              <FormLabel component="legend">Formato</FormLabel>
              <RadioGroup
                row
                name="export-format"
                value={format}
                onChange={(_e, v) => setFormat(v as ExportFormat)}
              >
                {EXPORT_FORMATS.map((f) => (
                  <FormControlLabel
                    key={f.value}
                    value={f.value}
                    control={<Radio />}
                    label={f.label}
                  />
                ))}
              </RadioGroup>
            </FormControl>

            <FormControl component="fieldset" disabled={exporting} error={noStatus}>
              <FormLabel component="legend">Scene da includere, per stato</FormLabel>
              <FormGroup row>
                {EXPORT_STATUSES.map((s) => (
                  <FormControlLabel
                    key={s.value}
                    control={
                      <Checkbox
                        checked={statuses.includes(s.value)}
                        onChange={() => toggleStatus(s.value)}
                      />
                    }
                    label={s.label}
                  />
                ))}
              </FormGroup>
              {noStatus && (
                <Alert severity="warning" role="alert" sx={{ mt: 1 }}>
                  Seleziona almeno uno stato: senza, nessuna scena verrebbe esportata.
                </Alert>
              )}
            </FormControl>

            <FormControl component="fieldset" disabled={exporting}>
              <FormLabel component="legend">Titoli</FormLabel>
              <FormGroup row>
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={includeSceneTitles}
                      onChange={(_e, v) => setSceneTitles(v)}
                    />
                  }
                  label="Titoli delle scene"
                />
                <FormControlLabel
                  control={
                    <Checkbox checked={includeActTitles} onChange={(_e, v) => setActTitles(v)} />
                  }
                  label="Titoli degli atti"
                />
              </FormGroup>
            </FormControl>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
              <TextField
                label="Autore (facoltativo)"
                size="small"
                fullWidth
                value={author}
                disabled={exporting}
                onChange={(e) => setAuthor(e.target.value)}
              />
              <TextField
                label="Sottotitolo (facoltativo)"
                size="small"
                fullWidth
                value={subtitle}
                disabled={exporting}
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </Stack>

            <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
              <TextField
                label="File di destinazione"
                size="small"
                fullWidth
                value={path}
                disabled={exporting}
                onChange={(e) => setPath(e.target.value)}
                helperText="Scegli il file con «Scegli…» oppure scrivi il percorso assoluto."
                slotProps={{ htmlInput: { spellCheck: false } }}
              />
              <Button
                variant="outlined"
                disabled={exporting || phase === "choosing"}
                onClick={() => void choosePath()}
                sx={{ flexShrink: 0, mt: 0.25 }}
              >
                Scegli…
              </Button>
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close} disabled={exporting}>
            Chiudi
          </Button>
          <Box sx={{ flex: 1 }} />
          <Button
            type="submit"
            variant="contained"
            disabled={!canExport}
            startIcon={exporting ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {exporting ? "Esporto…" : "Esporta"}
          </Button>
        </DialogActions>
      </Dialog>
      {/* Outside the form: its buttons must not submit it. Cancel has the focus (safe default). */}
      <Dialog
        open={open && overwritePending !== null}
        onClose={cancelOverwrite}
        role="alertdialog"
        aria-labelledby={OVERWRITE_TITLE_ID}
        aria-describedby={OVERWRITE_DESC_ID}
      >
        <DialogTitle id={OVERWRITE_TITLE_ID}>File già esistente</DialogTitle>
        <DialogContent>
          <DialogContentText id={OVERWRITE_DESC_ID}>
            Il file {overwritePending ? projectFileName(overwritePending.path) : ""} esiste già.
            Sostituirlo?
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button type="button" autoFocus onClick={cancelOverwrite}>
            Annulla
          </Button>
          <Button
            type="button"
            color="error"
            variant="contained"
            onClick={() => void confirmOverwrite()}
          >
            Sostituisci
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
