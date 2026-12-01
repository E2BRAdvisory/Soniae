import {
  Alert,
  Box,
  Button,
  List,
  ListItem,
  ListItemText,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import type { UsageTotals } from "../../lib/backend";
import { useMatrixStore } from "../../stores/matrixStore";
import { useUsageStore, type UsagePeriod } from "../../stores/usageStore";
import { ROLE_LABEL, USAGE_ROLES, formatDateTime, formatInt, formatMs } from "./usageFormat";

const PERIODS: readonly { value: UsagePeriod; label: string }[] = [
  { value: "session", label: "Sessione corrente" },
  { value: "day", label: "Ultime 24 ore" },
  { value: "all", label: "Tutto" },
];

interface RoleSum {
  calls: number;
  tokensIn: number;
  tokensOut: number;
  tokensCached: number;
  tokensCacheWrite: number;
  avgTtftMs: number;
}

/** Sums the rows of one role; the TTFT is the average weighted by calls of the rows that report it. */
function sumRole(rows: UsageTotals[]): RoleSum {
  const sum: RoleSum = {
    calls: 0,
    tokensIn: 0,
    tokensOut: 0,
    tokensCached: 0,
    tokensCacheWrite: 0,
    avgTtftMs: 0,
  };
  let ttftWeight = 0;
  let ttftTotal = 0;
  for (const r of rows) {
    sum.calls += r.calls;
    sum.tokensIn += r.tokensIn;
    sum.tokensOut += r.tokensOut;
    sum.tokensCached += r.tokensCached;
    sum.tokensCacheWrite += r.tokensCacheWrite;
    if (r.avgTtftMs > 0) {
      ttftWeight += r.calls;
      ttftTotal += r.avgTtftMs * r.calls;
    }
  }
  sum.avgTtftMs = ttftWeight > 0 ? ttftTotal / ttftWeight : 0;
  return sum;
}

const num = { align: "right" as const };

/** Token consumption (TR-05): per role, per model and the latest calls; live via soniae:usage. */
export function UsagePanel() {
  const status = useUsageStore((s) => s.status);
  const error = useUsageStore((s) => s.error);
  const period = useUsageStore((s) => s.period);
  const totals = useUsageStore((s) => s.totals);
  const recent = useUsageStore((s) => s.recent);
  const setPeriod = useUsageStore((s) => s.setPeriod);
  const load = useUsageStore((s) => s.load);
  const providers = useMatrixStore((s) => s.providers);
  const providerName = (id: string) => providers.find((p) => p.id === id)?.name ?? id;

  return (
    <Paper variant="outlined" component="section" aria-labelledby="usage-title" sx={{ p: 2 }}>
      <Stack spacing={2}>
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}
        >
          <Typography id="usage-title" variant="h6" component="h2">
            Consumo token
          </Typography>
          <ToggleButtonGroup
            exclusive
            size="small"
            value={period}
            aria-label="Periodo"
            onChange={(_e, v: UsagePeriod | null) => {
              if (v) void setPeriod(v);
            }}
          >
            {PERIODS.map((p) => (
              <ToggleButton key={p.value} value={p.value}>
                {p.label}
              </ToggleButton>
            ))}
          </ToggleButtonGroup>
        </Stack>

        {status === "no_project" && (
          <Typography color="text.secondary" role="status">
            Apri un progetto per vedere i consumi.
          </Typography>
        )}
        {status === "loading" && (
          <Typography color="text.secondary" role="status">
            Caricamento dei consumi...
          </Typography>
        )}
        {status === "error" && (
          <Alert
            severity="error"
            role="alert"
            action={
              <Button color="inherit" size="small" onClick={() => void load()}>
                Riprova
              </Button>
            }
          >
            {error}
          </Alert>
        )}
        {status === "ready" && (
          <>
            <TableContainer>
              <Table size="small" aria-label="Consumo per ruolo">
                <TableHead>
                  <TableRow>
                    <TableCell>Ruolo</TableCell>
                    <TableCell {...num}>Chiamate</TableCell>
                    <TableCell {...num}>Token in</TableCell>
                    <TableCell {...num}>Token out</TableCell>
                    <TableCell {...num}>Cache letta</TableCell>
                    <TableCell {...num}>Cache scritta</TableCell>
                    <TableCell {...num}>TTFT medio</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {USAGE_ROLES.map((role) => {
                    const s = sumRole(totals.filter((t) => t.role === role));
                    return (
                      <TableRow key={role}>
                        <TableCell component="th" scope="row">
                          {ROLE_LABEL[role]}
                        </TableCell>
                        <TableCell {...num}>{formatInt(s.calls)}</TableCell>
                        <TableCell {...num}>{formatInt(s.tokensIn)}</TableCell>
                        <TableCell {...num}>{formatInt(s.tokensOut)}</TableCell>
                        <TableCell {...num}>{formatInt(s.tokensCached)}</TableCell>
                        <TableCell {...num}>{formatInt(s.tokensCacheWrite)}</TableCell>
                        <TableCell {...num}>{formatMs(s.avgTtftMs)}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>

            <Box component="section" aria-labelledby="usage-models-title">
              <Typography
                id="usage-models-title"
                variant="subtitle2"
                component="h3"
                sx={{ mb: 0.5 }}
              >
                Dettaglio per modello
              </Typography>
              {totals.length === 0 ? (
                <Typography variant="body2" color="text.secondary" role="status">
                  Nessuna chiamata registrata nel periodo.
                </Typography>
              ) : (
                <TableContainer>
                  <Table size="small" aria-label="Consumo per modello">
                    <TableHead>
                      <TableRow>
                        <TableCell>Ruolo</TableCell>
                        <TableCell>Provider</TableCell>
                        <TableCell>Modello</TableCell>
                        <TableCell {...num}>Chiamate</TableCell>
                        <TableCell {...num}>Token in</TableCell>
                        <TableCell {...num}>Token out</TableCell>
                        <TableCell {...num}>Cache letta</TableCell>
                        <TableCell {...num}>TTFT medio</TableCell>
                        <TableCell {...num}>Durata media</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {totals.map((t) => (
                        <TableRow key={`${t.role}|${t.providerId}|${t.model}`}>
                          <TableCell>{ROLE_LABEL[t.role] ?? t.role}</TableCell>
                          <TableCell sx={{ overflowWrap: "anywhere" }}>
                            {providerName(t.providerId)}
                          </TableCell>
                          <TableCell sx={{ overflowWrap: "anywhere" }}>{t.model}</TableCell>
                          <TableCell {...num}>{formatInt(t.calls)}</TableCell>
                          <TableCell {...num}>{formatInt(t.tokensIn)}</TableCell>
                          <TableCell {...num}>{formatInt(t.tokensOut)}</TableCell>
                          <TableCell {...num}>{formatInt(t.tokensCached)}</TableCell>
                          <TableCell {...num}>{formatMs(t.avgTtftMs)}</TableCell>
                          <TableCell {...num}>{formatMs(t.avgDurationMs)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>

            <Box component="section" aria-labelledby="usage-recent-title">
              <Typography id="usage-recent-title" variant="subtitle2" component="h3">
                Ultimi consumi
              </Typography>
              {recent.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  Nessuna chiamata registrata.
                </Typography>
              ) : (
                <List dense disablePadding aria-label="Ultimi consumi">
                  {recent.map((e) => (
                    <ListItem key={e.id} disableGutters divider>
                      <ListItemText
                        primary={`${ROLE_LABEL[e.role] ?? e.role} · ${e.model}`}
                        secondary={`${formatInt(e.tokensIn)} in / ${formatInt(e.tokensOut)} out${
                          e.tokensCached > 0 ? ` / ${formatInt(e.tokensCached)} cache` : ""
                        } · ${formatDateTime(e.createdAt)}`}
                        slotProps={{ primary: { sx: { overflowWrap: "anywhere" } } }}
                      />
                    </ListItem>
                  ))}
                </List>
              )}
            </Box>
          </>
        )}
      </Stack>
    </Paper>
  );
}
