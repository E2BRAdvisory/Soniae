import { Autocomplete, Box, MenuItem, Paper, Stack, TextField, Typography } from "@mui/material";
import type { ModelInfo, ProviderConfig } from "../../lib/backend";
import {
  EFFORT_OPTIONS,
  budgetHint,
  effortHint,
  ROLE_INFO,
  type RoleForm,
  type RoleFormErrors,
  type RoleKey,
} from "./roleModel";

const NO_PROVIDER = "";

interface Props {
  roleKey: RoleKey;
  form: RoleForm;
  errors: RoleFormErrors;
  providers: ProviderConfig[];
  /** Models discovered for the provider of this role. */
  models: ModelInfo[];
  onChange: (patch: Partial<RoleForm>) => void;
}

/** Profile of one role: provider, model and generation parameters (FR-02.2, FR-02.3). */
export function RoleCard({ roleKey, form, errors, providers, models, onChange }: Props) {
  const info = ROLE_INFO[roleKey];
  const setModel = (model: string) => {
    const known = models.find((m) => m.id === model);
    // The context window follows a discovered model when it is known; the author can edit it.
    if (known && known.contextWindow > 0) {
      onChange({ model, contextWindow: String(known.contextWindow) });
    } else {
      onChange({ model });
    }
  };
  const numeric = { htmlInput: { inputMode: "decimal" as const } };
  const kind = providers.find((p) => p.id === form.providerId)?.kind;
  const providerMissing =
    form.providerId !== NO_PROVIDER && !providers.some((p) => p.id === form.providerId);

  return (
    <Paper
      component="section"
      variant="outlined"
      role="group"
      aria-label={info.label}
      sx={{ p: 2, flex: 1, minWidth: 0 }}
    >
      <Stack spacing={1.5}>
        <Box>
          <Typography variant="subtitle1" component="h3">
            {info.label}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {info.note}
          </Typography>
        </Box>
        <TextField
          select
          size="small"
          label="Provider"
          value={form.providerId}
          onChange={(e) => onChange({ providerId: e.target.value, model: "" })}
          error={!!errors.providerId}
          helperText={errors.providerId}
        >
          <MenuItem value={NO_PROVIDER}>Nessun provider</MenuItem>
          {providerMissing && (
            <MenuItem value={form.providerId} disabled>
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
          inputValue={form.model}
          onInputChange={(_e, v, reason) => {
            if (reason === "reset") return; // handled by onChange (selection)
            setModel(v);
          }}
          onChange={(_e, v) => {
            if (typeof v === "string") setModel(v);
          }}
          disabled={form.providerId === NO_PROVIDER}
          renderInput={(params) => (
            <TextField
              {...params}
              label="Modello"
              error={!!errors.model}
              helperText={
                errors.model ??
                (models.length === 0
                  ? "Scrivi il nome del modello, oppure usa «Scopri modelli» nel provider."
                  : "Scegli un modello scoperto o scrivi il nome a mano.")
              }
            />
          )}
        />
        <Stack direction="row" spacing={1.5}>
          <TextField
            label="Temperature"
            size="small"
            value={form.temperature}
            onChange={(e) => onChange({ temperature: e.target.value })}
            error={!!errors.temperature}
            helperText={errors.temperature ?? "0 - 2"}
            slotProps={numeric}
            sx={{ flex: 1 }}
          />
          <TextField
            label="Top-p"
            size="small"
            value={form.topP}
            onChange={(e) => onChange({ topP: e.target.value })}
            error={!!errors.topP}
            helperText={errors.topP ?? "0 - 1, opzionale"}
            slotProps={numeric}
            sx={{ flex: 1 }}
          />
        </Stack>
        <Stack direction="row" spacing={1.5}>
          <TextField
            label="Token massimi di output"
            size="small"
            value={form.maxOutputTokens}
            onChange={(e) => onChange({ maxOutputTokens: e.target.value })}
            error={!!errors.maxOutputTokens}
            helperText={errors.maxOutputTokens}
            slotProps={numeric}
            sx={{ flex: 1 }}
          />
          <TextField
            label="Finestra di contesto"
            size="small"
            value={form.contextWindow}
            onChange={(e) => onChange({ contextWindow: e.target.value })}
            error={!!errors.contextWindow}
            helperText={errors.contextWindow ?? "Token; 0 = predefinita (8192)"}
            slotProps={numeric}
            sx={{ flex: 1 }}
          />
        </Stack>
        <Stack direction="row" spacing={1.5}>
          <TextField
            label="Budget di ragionamento"
            size="small"
            value={form.reasoningBudget}
            onChange={(e) => onChange({ reasoningBudget: e.target.value })}
            error={!!errors.reasoningBudget}
            helperText={errors.reasoningBudget ?? budgetHint(kind, form.reasoningBudget)}
            slotProps={numeric}
            sx={{ flex: 1 }}
          />
          <TextField
            select
            label="Sforzo di ragionamento"
            size="small"
            value={form.reasoningEffort}
            onChange={(e) => onChange({ reasoningEffort: e.target.value })}
            error={!!errors.reasoningEffort}
            helperText={errors.reasoningEffort ?? effortHint(kind)}
            sx={{ flex: 1 }}
          >
            {EFFORT_OPTIONS.map((o) => (
              <MenuItem key={o.value} value={o.value}>
                {o.label}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        <TextField
          label="System prompt personalizzato"
          size="small"
          multiline
          minRows={3}
          maxRows={12}
          value={form.systemPrompt}
          onChange={(e) => onChange({ systemPrompt: e.target.value })}
          helperText="Facoltativo: viene anteposto alle regole di stile del progetto."
        />
      </Stack>
    </Paper>
  );
}
