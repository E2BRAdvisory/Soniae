import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";

const NO_MODELS: never[] = [];

/** Model discovery (FR-02.1) and connection test with time to first token. */
export function ConnectionTools({ providerId }: { providerId: string }) {
  const models = useMatrixStore((s) => s.models[providerId]) ?? NO_MODELS;
  const discover = useMatrixStore((s) => s.discover);
  const testConnection = useMatrixStore((s) => s.testConnection);
  // Kept in the store: it survives a change of selection in the provider list.
  const lastTest = useMatrixStore((s) => s.lastTests[providerId]);
  const [model, setModel] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);

  const onDiscover = async () => {
    setDiscovering(true);
    setDiscoverError(null);
    const r = await discover(providerId);
    setDiscovering(false);
    if (isFailure(r)) setDiscoverError(r.error);
    else setDiscovered(true);
  };

  const onTest = async () => {
    setTesting(true);
    setTestError(null);
    const r = await testConnection(providerId, model);
    setTesting(false);
    if (isFailure(r)) setTestError(r.error);
  };

  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle2" component="h3">
        Modelli e connessione
      </Typography>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: "flex-start" }}>
        <Button
          variant="outlined"
          disabled={discovering}
          onClick={() => void onDiscover()}
          startIcon={discovering ? <CircularProgress size={16} /> : undefined}
        >
          Scopri modelli
        </Button>
        <TextField
          select
          size="small"
          label="Modello per la prova"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          sx={{ minWidth: 240 }}
        >
          <MenuItem value="">Automatico</MenuItem>
          {models.map((m) => (
            <MenuItem key={m.id} value={m.id}>
              {m.id}
            </MenuItem>
          ))}
        </TextField>
        <Button
          variant="contained"
          disabled={testing}
          onClick={() => void onTest()}
          startIcon={testing ? <CircularProgress size={16} color="inherit" /> : undefined}
        >
          Prova connessione
        </Button>
      </Stack>

      {discoverError && (
        <Alert severity="error" role="alert">
          {discoverError}
        </Alert>
      )}
      {testError && (
        <Alert severity="error" role="alert">
          {testError}
        </Alert>
      )}
      {!testError &&
        !testing &&
        lastTest &&
        (lastTest.test.ok ? (
          <Alert severity="success" role="status">
            Connessione riuscita: primo token in {Math.round(lastTest.test.ttftMs)} ms
            {lastTest.model ? ` (modello ${lastTest.model})` : ""}.
          </Alert>
        ) : (
          <Alert severity="error" role="alert">
            Connessione non riuscita: {lastTest.test.error || "errore sconosciuto."}
          </Alert>
        ))}

      {discovered && models.length === 0 && !discoverError && (
        <Typography variant="body2" color="text.secondary" role="status">
          Il provider non ha elencato alcun modello: scrivi il nome a mano nella matrice dei ruoli.
        </Typography>
      )}
      {models.length > 0 && (
        <Box>
          <TableContainer
            sx={{ maxHeight: 260, border: 1, borderColor: "divider", borderRadius: 1 }}
          >
            <Table size="small" stickyHeader aria-label="Modelli scoperti">
              <TableHead>
                <TableRow>
                  <TableCell>Modello</TableCell>
                  <TableCell align="right">Finestra di contesto</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {models.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell sx={{ overflowWrap: "anywhere" }}>{m.id}</TableCell>
                    <TableCell align="right">
                      {m.contextWindow > 0
                        ? m.contextWindow.toLocaleString("it-IT")
                        : "sconosciuta"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </Box>
      )}
    </Stack>
  );
}
