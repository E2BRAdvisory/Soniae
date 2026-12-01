import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { Role, type CritiqueTestResult } from "../../lib/backend";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";
import { CritiqueResult } from "./CritiqueResult";

const NO_MODELS: never[] = [];
const DEFAULT_PROVIDER = "";

/**
 * «Prova il prompt di critica»: runs the Reviewer prompt on a passage with the
 * profile of the Reviewer or a provider and model chosen here. Nothing is saved.
 * A running test cannot be stopped in Go: «Annulla» (or closing the window) only
 * makes the UI ignore its answer.
 */
export function CritiquePanel() {
  const providers = useMatrixStore((s) => s.providers);
  const matrix = useMatrixStore((s) => s.matrix);
  const modelsByProvider = useMatrixStore((s) => s.models);
  const testCritique = useMatrixStore((s) => s.testCritique);
  const [text, setText] = useState("");
  const [beat, setBeat] = useState("");
  const [providerId, setProviderId] = useState(DEFAULT_PROVIDER);
  const [model, setModel] = useState("");
  const [errors, setErrors] = useState<{ text?: string; model?: string }>({});
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [result, setResult] = useState<CritiqueTestResult | null>(null);
  // Bumped by every run, cancel and unmount: only the answer of the latest run counts.
  const runId = useRef(0);
  useEffect(
    () => () => {
      runId.current++;
    },
    [],
  );

  const reviewer = matrix?.reviewer;
  const providerMissing =
    providerId !== DEFAULT_PROVIDER && !providers.some((p) => p.id === providerId);
  const models = modelsByProvider[providerId] ?? NO_MODELS;
  const reviewerUnset = providerId === DEFAULT_PROVIDER && !!reviewer && reviewer.providerId === "";

  const onRun = async () => {
    const e: typeof errors = {};
    if (text.trim() === "") e.text = "Incolla il testo da valutare.";
    if (providerId !== DEFAULT_PROVIDER && model.trim() === "")
      e.model = "Scegli o scrivi il modello.";
    if (providerMissing) e.model = "Il provider scelto non esiste più.";
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    const id = ++runId.current;
    setRunning(true);
    setFailure(null);
    setResult(null);
    const r = await testCritique({
      text,
      beat: beat.trim(),
      role: Role.RoleReviewer,
      providerId,
      model: model.trim(),
    });
    if (id !== runId.current) return; // canceled or closed
    setRunning(false);
    if (isFailure(r)) setFailure(r.error);
    else setResult(r.result);
  };

  const onCancel = () => {
    runId.current++;
    setRunning(false);
  };

  return (
    <Paper variant="outlined" component="section" aria-labelledby="critique-title" sx={{ p: 2 }}>
      <Box
        component="form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!running) void onRun();
        }}
      >
        <Stack spacing={1.5}>
          <Typography id="critique-title" variant="h6" component="h2">
            Prova il prompt di critica
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Esegue il prompt del Reviewer su un brano di testo, senza scena e senza salvare nulla.
            Utile per confrontare modelli e profili.
          </Typography>
          <TextField
            label="Testo da valutare"
            required
            multiline
            minRows={4}
            maxRows={14}
            value={text}
            onChange={(e) => setText(e.target.value)}
            error={!!errors.text}
            helperText={errors.text}
          />
          <TextField
            label="Beat della scena"
            size="small"
            multiline
            maxRows={4}
            value={beat}
            onChange={(e) => setBeat(e.target.value)}
            helperText="Facoltativo: cosa doveva succedere nella scena."
          />
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.5}>
            <TextField
              select
              size="small"
              label="Provider per la critica"
              value={providerId}
              onChange={(e) => {
                setProviderId(e.target.value);
                setModel("");
              }}
              helperText={
                reviewerUnset
                  ? "Il Reviewer non ha un provider: sceglilo qui o nella matrice dei ruoli."
                  : undefined
              }
              sx={{ flex: 1 }}
            >
              <MenuItem value={DEFAULT_PROVIDER}>Profilo del Reviewer</MenuItem>
              {providerMissing && (
                <MenuItem value={providerId} disabled>
                  (provider non più disponibile)
                </MenuItem>
              )}
              {providers.map((p) => (
                <MenuItem key={p.id} value={p.id}>
                  {p.name}
                </MenuItem>
              ))}
            </TextField>
            <Autocomplete
              freeSolo
              size="small"
              options={models.map((m) => m.id)}
              inputValue={model}
              onInputChange={(_e, v, reason) => {
                if (reason === "reset") return;
                setModel(v);
              }}
              onChange={(_e, v) => {
                if (typeof v === "string") setModel(v);
              }}
              sx={{ flex: 1 }}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label="Modello per la critica"
                  error={!!errors.model}
                  helperText={
                    errors.model ??
                    (providerId === DEFAULT_PROVIDER
                      ? "Vuoto: usa il modello del Reviewer."
                      : "Obbligatorio con un provider scelto qui.")
                  }
                />
              )}
            />
          </Stack>
          <Stack direction="row" spacing={1}>
            <Button
              type="submit"
              variant="contained"
              disabled={running}
              startIcon={running ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              Esegui
            </Button>
            {running && <Button onClick={onCancel}>Annulla</Button>}
          </Stack>
          {running && (
            <Typography variant="body2" color="text.secondary" role="status">
              Valutazione in corso...
            </Typography>
          )}
          {failure && (
            <Alert severity="error" role="alert">
              {failure}
            </Alert>
          )}
          {result && <CritiqueResult result={result} />}
        </Stack>
      </Box>
    </Paper>
  );
}
