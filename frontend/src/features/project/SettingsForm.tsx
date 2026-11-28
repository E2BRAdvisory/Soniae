import { useState } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import type { ProjectSettings } from "../../lib/backend";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import {
  MAX_CONTEXT_PARAGRAPHS,
  MAX_LOOPS,
  MAX_THRESHOLD,
  parseSettings,
  toForm,
  type CriterionRow,
  type Form,
} from "./settingsModel";

function sameSettings(a: ProjectSettings, b: ProjectSettings): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Pipeline settings of the project: context, Auto-Refine and Reviewer criteria. */
export function SettingsForm({ settings }: { settings: ProjectSettings }) {
  const saveSettings = useProjectMetaStore((s) => s.saveSettings);
  const [form, setForm] = useState<Form>(() => toForm(settings));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const parsed = parseSettings(form);
  const dirty = "settings" in parsed ? !sameSettings(parsed.settings, settings) : true;
  const set = (patch: Partial<Form>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const setCriterion = (i: number, patch: Partial<CriterionRow>) =>
    set({ criteria: form.criteria.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  const onSave = async () => {
    const p = parseSettings(form);
    if ("errors" in p) {
      setErrors(p.errors);
      return;
    }
    setErrors([]);
    setSaving(true);
    const r = await saveSettings(p.settings);
    setSaving(false);
    if ("error" in r) setErrors([r.error]);
    else setSaved(true);
  };

  return (
    <Box
      component="form"
      aria-labelledby="settings-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <Stack spacing={2}>
        <Typography id="settings-title" variant="h6" component="h2">
          Impostazioni pipeline
        </Typography>
        <TextField
          label="Paragrafi di contesto"
          size="small"
          type="number"
          value={form.contextParagraphs}
          onChange={(e) => set({ contextParagraphs: e.target.value })}
          slotProps={{ htmlInput: { min: 0, max: MAX_CONTEXT_PARAGRAPHS, step: 1 } }}
          helperText="Quanti paragrafi finali della scena precedente entrano nel prompt."
        />
        <Alert severity="info" role="note">
          Il Revisore non è ancora attivo: soglia, cicli e criteri vengono salvati ma per ora non
          hanno effetto sulla generazione.
        </Alert>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
          <TextField
            label="Soglia di Auto-Refine"
            size="small"
            type="number"
            value={form.refineThreshold}
            onChange={(e) => set({ refineThreshold: e.target.value })}
            slotProps={{ htmlInput: { min: 0, max: MAX_THRESHOLD, step: 0.5 } }}
            helperText="Punteggio (0-10) sotto cui il testo viene riscritto."
            sx={{ flex: 1 }}
          />
          <TextField
            label="Cicli massimi di Auto-Refine"
            size="small"
            type="number"
            value={form.refineMaxLoops}
            onChange={(e) => set({ refineMaxLoops: e.target.value })}
            slotProps={{ htmlInput: { min: 0, max: MAX_LOOPS, step: 1 } }}
            helperText="Da 0 a 3."
            sx={{ flex: 1 }}
          />
        </Stack>

        <Stack spacing={1} component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
          <Typography variant="subtitle2" component="legend">
            Criteri del Revisore
          </Typography>
          {form.criteria.length === 0 && (
            <Typography variant="body2" color="text.secondary">
              Nessun criterio: il Revisore userà quelli predefiniti.
            </Typography>
          )}
          {form.criteria.map((c, i) => (
            <Stack
              key={i}
              direction="row"
              spacing={1}
              role="group"
              aria-label={`Criterio ${i + 1}`}
            >
              <TextField
                size="small"
                label="Nome del criterio"
                value={c.name}
                onChange={(e) => setCriterion(i, { name: e.target.value })}
                sx={{ flex: 2 }}
              />
              <TextField
                size="small"
                label="Peso"
                type="number"
                value={c.weight}
                onChange={(e) => setCriterion(i, { weight: e.target.value })}
                slotProps={{ htmlInput: { min: 0, step: 0.5 } }}
                sx={{ flex: 1 }}
              />
              <Button
                size="small"
                color="error"
                aria-label={`Rimuovi criterio ${i + 1}`}
                onClick={() => set({ criteria: form.criteria.filter((_x, j) => j !== i) })}
              >
                Rimuovi
              </Button>
            </Stack>
          ))}
          <Box>
            <Button
              size="small"
              variant="outlined"
              onClick={() => set({ criteria: [...form.criteria, { name: "", weight: "1" }] })}
            >
              Aggiungi criterio
            </Button>
          </Box>
        </Stack>

        {errors.length > 0 && (
          <Alert severity="error" role="alert">
            {errors.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </Alert>
        )}
        {saved && !dirty && (
          <Alert severity="success" role="status">
            Impostazioni salvate.
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Button type="submit" variant="contained" disabled={saving || !dirty}>
            Salva impostazioni
          </Button>
          {dirty && (
            <Typography variant="caption" color="text.secondary" role="status">
              Modifiche non salvate
            </Typography>
          )}
        </Stack>
      </Stack>
    </Box>
  );
}
