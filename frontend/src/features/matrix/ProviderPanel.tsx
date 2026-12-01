import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import type { ProviderConfig, ProviderStatus } from "../../lib/backend";
import { ERROR_CODES, messageForCode, type ErrorCode } from "../../lib/errors";
import { useMatrixStore } from "../../stores/matrixStore";
import { ApiKeyField } from "./ApiKeyField";
import { ConnectionTools } from "./ConnectionTools";
import { ProviderForm } from "./ProviderForm";
import { kindLabel } from "./providerModel";

type Selection = { id: string } | "new" | null;

/** Text of a provider's reachability: used as accessible name and tooltip. */
function statusText(status: ProviderStatus | undefined, checking: boolean): string {
  if (!status) return checking ? "Verifica in corso" : "Non verificato";
  if (status.ok) return `Raggiungibile, ${Math.round(status.latencyMs)} ms`;
  const known = (ERROR_CODES as readonly string[]).includes(status.errorCode);
  const reason = known ? messageForCode(status.errorCode as ErrorCode) : status.error;
  return `Non raggiungibile: ${reason || "errore sconosciuto."}`;
}

/** Green / red / grey dot with a textual label (never colour alone). */
function StatusDot({
  status,
  checking,
}: {
  status: ProviderStatus | undefined;
  checking: boolean;
}) {
  const text = statusText(status, checking);
  const color = !status ? "text.disabled" : status.ok ? "success.main" : "error.main";
  return (
    <Box
      component="span"
      role="img"
      aria-label={`Stato: ${text}`}
      title={text}
      sx={{
        width: 10,
        height: 10,
        borderRadius: "50%",
        bgcolor: color,
        flexShrink: 0,
        display: "inline-block",
      }}
    />
  );
}

function StatusCaption({ status }: { status: ProviderStatus | undefined }) {
  if (!status) return null;
  return (
    <Typography
      variant="caption"
      color={status.ok ? "text.secondary" : "error"}
      sx={{ whiteSpace: "nowrap" }}
    >
      {status.ok ? `${Math.round(status.latencyMs)} ms` : "Non raggiungibile"}
    </Typography>
  );
}

function ProviderRow({
  provider,
  selected,
  status,
  checking,
  onSelect,
}: {
  provider: ProviderConfig;
  selected: boolean;
  status: ProviderStatus | undefined;
  checking: boolean;
  onSelect: () => void;
}) {
  return (
    <ListItemButton selected={selected} onClick={onSelect}>
      <ListItemText
        primary={provider.name}
        secondary={`${kindLabel(provider.kind)} · ${provider.baseUrl}`}
        slotProps={{ secondary: { sx: { overflowWrap: "anywhere" } } }}
      />
      <Stack sx={{ ml: 1, alignItems: "flex-end" }}>
        <Chip
          size="small"
          color={provider.hasApiKey ? "success" : "default"}
          variant={provider.hasApiKey ? "filled" : "outlined"}
          label={provider.hasApiKey ? "Chiave impostata" : "Nessuna chiave"}
        />
        <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mt: 0.5 }}>
          <StatusCaption status={status} />
          <StatusDot status={status} checking={checking} />
        </Stack>
      </Stack>
    </ListItemButton>
  );
}

/** Provider list on the left, details (form, key, discovery, test) on the right. */
export function ProviderPanel() {
  const providers = useMatrixStore((s) => s.providers);
  const statuses = useMatrixStore((s) => s.statuses);
  const checking = useMatrixStore((s) => s.checking);
  const checkError = useMatrixStore((s) => s.checkError);
  const checkProviders = useMatrixStore((s) => s.checkProviders);
  const [selection, setSelectionRaw] = useState<Selection>(null);
  // The provider just created: its form is remounted (key new -> id) and must keep the confirmation.
  const [justCreated, setJustCreated] = useState<string | null>(null);
  const setSelection = (s: Selection) => {
    setJustCreated(null);
    setSelectionRaw(s);
  };
  const selected =
    selection && selection !== "new" ? providers.find((p) => p.id === selection.id) : undefined;
  // A provider deleted from another window disappears from the list: show nothing selected.
  const current: Selection = selection === "new" ? "new" : selected ? { id: selected.id } : null;

  return (
    <Box component="section" aria-labelledby="providers-title">
      <Stack
        direction="row"
        spacing={1}
        sx={{ mb: 1, justifyContent: "space-between", alignItems: "center" }}
      >
        <Typography id="providers-title" variant="h6" component="h2">
          Provider
        </Typography>
        <Stack direction="row" spacing={1}>
          <Button
            variant="outlined"
            size="small"
            disabled={checking || providers.length === 0}
            onClick={() => void checkProviders()}
            startIcon={checking ? <CircularProgress size={14} /> : undefined}
          >
            Verifica tutti
          </Button>
          <Button variant="outlined" size="small" onClick={() => setSelection("new")}>
            Nuovo provider
          </Button>
        </Stack>
      </Stack>
      {checkError && (
        <Alert severity="error" role="alert" sx={{ mb: 1 }}>
          {checkError}
        </Alert>
      )}
      <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ alignItems: "flex-start" }}>
        <Paper variant="outlined" sx={{ width: { xs: "100%", md: 340 }, flexShrink: 0 }}>
          {providers.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
              Nessun provider configurato. Crea il primo con «Nuovo provider» o con un preset.
            </Typography>
          ) : (
            <List dense disablePadding aria-label="Provider configurati">
              {providers.map((p) => (
                <ProviderRow
                  key={p.id}
                  provider={p}
                  selected={current !== null && current !== "new" && current.id === p.id}
                  status={statuses[p.id]}
                  checking={checking}
                  onSelect={() => setSelection({ id: p.id })}
                />
              ))}
            </List>
          )}
        </Paper>
        <Paper variant="outlined" sx={{ flex: 1, minWidth: 0, p: 2, width: "100%" }}>
          {current === null && (
            <Typography variant="body2" color="text.secondary">
              Scegli un provider dall'elenco per modificarlo, oppure creane uno nuovo.
            </Typography>
          )}
          {current === "new" && (
            <ProviderForm
              key="new"
              provider={null}
              onSaved={(p) => {
                setSelectionRaw({ id: p.id });
                setJustCreated(p.id);
              }}
              onDeleted={() => setSelection(null)}
            />
          )}
          {selected && current !== "new" && (
            <Stack spacing={3}>
              <ProviderForm
                key={selected.id}
                provider={selected}
                initialSaved={justCreated === selected.id}
                onSaved={() => undefined}
                onDeleted={() => setSelection(null)}
              />
              <ApiKeyField
                key={`key-${selected.id}`}
                providerId={selected.id}
                hasKey={selected.hasApiKey}
              />
              <ConnectionTools
                key={`${selected.id}|${selected.baseUrl}|${selected.kind}|${selected.hasApiKey}`}
                providerId={selected.id}
              />
            </Stack>
          )}
        </Paper>
      </Stack>
    </Box>
  );
}
