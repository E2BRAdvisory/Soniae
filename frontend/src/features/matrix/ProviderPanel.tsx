import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  Typography,
} from "@mui/material";
import { ProviderKind } from "../../lib/backend";
import { useMatrixStore } from "../../stores/matrixStore";
import { ApiKeyField } from "./ApiKeyField";
import { ConnectionTools } from "./ConnectionTools";
import { ProviderForm } from "./ProviderForm";
import { kindLabel } from "./providerModel";

type Selection = { id: string } | "new" | null;

/** Provider list on the left, details (form, key, discovery, test) on the right. */
export function ProviderPanel() {
  const providers = useMatrixStore((s) => s.providers);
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
        <Button variant="outlined" size="small" onClick={() => setSelection("new")}>
          Nuovo provider
        </Button>
      </Stack>
      <Stack direction={{ xs: "column", md: "row" }} spacing={2} sx={{ alignItems: "flex-start" }}>
        <Paper variant="outlined" sx={{ width: { xs: "100%", md: 340 }, flexShrink: 0 }}>
          {providers.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ p: 2 }}>
              Nessun provider configurato. Crea il primo con «Nuovo provider» o con un preset.
            </Typography>
          ) : (
            <List dense disablePadding aria-label="Provider configurati">
              {providers.map((p) => (
                <ListItemButton
                  key={p.id}
                  selected={current !== null && current !== "new" && current.id === p.id}
                  onClick={() => setSelection({ id: p.id })}
                >
                  <ListItemText
                    primary={p.name}
                    secondary={`${kindLabel(p.kind)} · ${p.baseUrl}`}
                    slotProps={{ secondary: { sx: { overflowWrap: "anywhere" } } }}
                  />
                  <Chip
                    size="small"
                    color={p.hasApiKey ? "success" : "default"}
                    variant={p.hasApiKey ? "filled" : "outlined"}
                    label={p.hasApiKey ? "Chiave impostata" : "Nessuna chiave"}
                    sx={{ ml: 1 }}
                  />
                </ListItemButton>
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
                supported={selected.kind === ProviderKind.ProviderOpenAICompatible}
              />
              {selected.kind !== ProviderKind.ProviderOpenAICompatible && (
                <Alert severity="info" role="note">
                  Questo tipo di provider può essere salvato, ma la connessione sarà disponibile in
                  una versione successiva.
                </Alert>
              )}
            </Stack>
          )}
        </Paper>
      </Stack>
    </Box>
  );
}
