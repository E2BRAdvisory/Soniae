import { useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import type { ProviderConfig, RoleMatrix } from "../../lib/backend";
import { ProviderKind } from "../../lib/backend";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";
import {
  KIND_OPTIONS,
  PRESETS,
  requiresApiKey,
  validateProviderForm,
  type ProviderForm as Form,
  type ProviderFormErrors,
} from "./providerModel";
import { ROLE_INFO, ROLE_KEYS } from "./roleModel";

function sameForm(a: Form, b: Form): boolean {
  return a.name === b.name && a.kind === b.kind && a.baseUrl === b.baseUrl;
}

function rolesUsing(matrix: RoleMatrix | null, providerId: string): string[] {
  if (!matrix) return [];
  return ROLE_KEYS.filter((k) => matrix[k].providerId === providerId).map(
    (k) => ROLE_INFO[k].label,
  );
}

/** Create or edit a provider; deletion asks for confirmation. */
export function ProviderForm({
  provider,
  initialSaved = false,
  onSaved,
  onDeleted,
}: {
  /** null: a new provider. */
  provider: ProviderConfig | null;
  /** Shows «Provider salvato.» from the start (the form of a new provider is remounted after creation). */
  initialSaved?: boolean;
  onSaved: (p: ProviderConfig) => void;
  onDeleted: () => void;
}) {
  const matrix = useMatrixStore((s) => s.matrix);
  const saveProvider = useMatrixStore((s) => s.saveProvider);
  const deleteProvider = useMatrixStore((s) => s.deleteProvider);
  const server: Form = {
    name: provider?.name ?? "",
    kind: provider?.kind ?? ProviderKind.ProviderOpenAICompatible,
    baseUrl: provider?.baseUrl ?? "",
  };
  const [form, setForm] = useState<Form>(server);
  // Last values received from the backend: when they change (another window, or
  // our own save) an untouched form follows them; a form being edited is kept.
  const [base, setBase] = useState<Form>(server);
  if (provider && !sameForm(server, base)) {
    setBase(server);
    if (sameForm(form, base)) setForm(server);
  }
  const [errors, setErrors] = useState<ProviderFormErrors>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(initialSaved);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const patch = (p: Partial<Form>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...p }));
  };
  const needsKey = !provider?.hasApiKey && requiresApiKey(form.kind, form.baseUrl);

  const onSave = async () => {
    const e = validateProviderForm(form);
    setErrors(e);
    setFailure(null);
    if (Object.keys(e).length > 0) return;
    setBusy(true);
    const r = await saveProvider({
      id: provider?.id ?? "",
      name: form.name.trim(),
      kind: form.kind,
      baseUrl: form.baseUrl.trim(),
      hasApiKey: provider?.hasApiKey ?? false,
    });
    setBusy(false);
    if (isFailure(r)) {
      setFailure(r.error);
      return;
    }
    setSaved(true);
    onSaved(r.provider);
  };

  const onDelete = async () => {
    if (!provider) return;
    setBusy(true);
    const r = await deleteProvider(provider.id);
    setBusy(false);
    setConfirming(false);
    if (isFailure(r)) setFailure(r.error);
    else onDeleted();
  };

  const used = provider ? rolesUsing(matrix, provider.id) : [];

  return (
    <Box
      component="form"
      aria-label={provider ? "Modifica provider" : "Nuovo provider"}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <Stack spacing={1.5}>
        <Typography variant="subtitle2" component="h3">
          {provider ? "Provider" : "Nuovo provider"}
        </Typography>
        <Stack
          direction="row"
          spacing={1}
          useFlexGap
          sx={{ flexWrap: "wrap" }}
          role="group"
          aria-label="Preset rapidi"
        >
          <Typography variant="body2" color="text.secondary" sx={{ alignSelf: "center" }}>
            Preset:
          </Typography>
          {PRESETS.map((p) => (
            <Chip
              key={p.label}
              label={p.label}
              size="small"
              variant="outlined"
              clickable
              onClick={() =>
                patch({
                  name: p.name,
                  baseUrl: p.baseUrl,
                  kind: p.kind,
                })
              }
            />
          ))}
        </Stack>
        <TextField
          label="Nome"
          size="small"
          required
          value={form.name}
          onChange={(e) => patch({ name: e.target.value })}
          error={!!errors.name}
          helperText={errors.name}
        />
        <TextField
          select
          label="Tipo"
          size="small"
          value={form.kind}
          onChange={(e) => patch({ kind: e.target.value as ProviderKind })}
        >
          {KIND_OPTIONS.map((k) => (
            <MenuItem key={k.value} value={k.value}>
              {k.label}
            </MenuItem>
          ))}
        </TextField>
        {needsKey && (
          <Alert severity="info" role="note">
            Questo provider richiede una chiave API: dopo il salvataggio impostala nel campo
            dedicato. Non viene mai mostrata né salvata nel file del progetto.
          </Alert>
        )}
        <TextField
          label="URL base"
          size="small"
          required
          value={form.baseUrl}
          onChange={(e) => patch({ baseUrl: e.target.value })}
          error={!!errors.baseUrl}
          helperText={errors.baseUrl ?? "Per esempio http://localhost:11434/v1"}
          slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: "off", inputMode: "url" } }}
        />
        {failure && (
          <Alert severity="error" role="alert">
            {failure}
          </Alert>
        )}
        {saved && (
          <Alert severity="success" role="status">
            Provider salvato.
          </Alert>
        )}
        <Stack direction="row" spacing={1}>
          <Button type="submit" variant="contained" disabled={busy}>
            {provider ? "Salva provider" : "Crea provider"}
          </Button>
          {provider && (
            <Button
              color="error"
              variant="outlined"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              Elimina provider
            </Button>
          )}
        </Stack>
      </Stack>

      <Dialog open={confirming} onClose={() => setConfirming(false)} aria-labelledby="del-title">
        <DialogTitle id="del-title">Eliminare il provider?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            «{provider?.name}» e la sua chiave API verranno rimossi.
            {used.length > 0
              ? ` I ruoli che lo usano (${used.join(", ")}) resteranno senza provider e senza modello.`
              : " Nessun ruolo lo usa."}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)} autoFocus>
            Annulla
          </Button>
          <Button color="error" onClick={() => void onDelete()} disabled={busy}>
            Elimina
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
