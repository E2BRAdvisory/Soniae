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
import type { ConnectionTest } from "../../lib/backend";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";

const NO_MODELS: never[] = [];

type TestView = { kind: "result"; test: ConnectionTest } | { kind: "error"; text: string } | null;

/** Model discovery (FR-02.1) and connection test with time to first token. */
export function ConnectionTools({
  providerId,
  supported,
}: {
  providerId: string;
  supported: boolean;
}) {
  const models = useMatrixStore((s) => s.models[providerId]) ?? NO_MODELS;
  const discover = useMatrixStore((s) => s.discover);
  const testConnection = useMatrixStore((s) => s.testConnection);
  const [model, setModel] = useState("");
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discovered, setDiscovered] = useState(false);
  const [testing, setTesting] = useState(false);
  const [view, setView] = useState<TestView>(null);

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
    setView(null);
    const r = await testConnection(providerId, model);
    setTesting(false);
    setView(isFailure(r) ? { kind: "error", text: r.error } : { kind: "result", test: r.test });
  };

  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle2" component="h3">
        Modelli e connessione
      </Typography>
      {!supported && (
        <Alert severity="info" role="note">
          Scoperta dei modelli e prova di connessione: connessione disponibile in una versione
          successiva.
        </Alert>
      )}
      <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: "flex-start" }}>
        <Button
          variant="outlined"
          disabled={!supported || discovering}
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
          disabled={!supported}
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
          disabled={!supported || testing}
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
      {view?.kind === "error" && (
        <Alert severity="error" role="alert">
          {view.text}
        </Alert>
      )}
      {view?.kind === "result" &&
        (view.test.ok ? (
          <Alert severity="success" role="status">
            Connessione riuscita: primo token in {Math.round(view.test.ttftMs)} ms.
          </Alert>
        ) : (
          <Alert severity="error" role="alert">
            Connessione non riuscita: {view.test.error || "errore sconosciuto."}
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
