import { useState } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import type { ProjectSettings } from "../../lib/backend";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { UnsavedFormGuard } from "../unsaved/UnsavedFormGuard";
import {
  MAX_CONTEXT_PARAGRAPHS,
  MAX_LOOPS,
  MAX_THRESHOLD,
  parseSettings,
  toForm,
  type CriterionRow,
  type Form,
} from "./settingsModel";

/** Field by field: the key order of the backend object differs from the form's. */
function sameSettings(a: ProjectSettings, b: ProjectSettings): boolean {
  const ca = a.reviewCriteria ?? [];
  const cb = b.reviewCriteria ?? [];
  return (
    a.contextParagraphs === b.contextParagraphs &&
    a.refineThreshold === b.refineThreshold &&
    a.refineMaxLoops === b.refineMaxLoops &&
    ca.length === cb.length &&
    ca.every((c, i) => c.name === cb[i].name && c.weight === cb[i].weight)
  );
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

  /** Validates and saves; true when the settings are stored (errors stay in the form). */
  const onSave = async (): Promise<boolean> => {
    const p = parseSettings(form);
    if ("errors" in p) {
      setErrors(p.errors);
      return false;
    }
    setErrors([]);
    setSaving(true);
    const r = await saveSettings(p.settings);
    setSaving(false);
    if ("error" in r) {
      setErrors([r.error]);
      return false;
    }
    setSaved(true);
    return true;
  };

  // Opening or closing a project, or quitting, asks before this form is lost.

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
      <UnsavedFormGuard
        id="project-settings"
        label="le impostazioni della pipeline"
        dirty={dirty}
        isValid={() => "settings" in parsed}
        save={onSave}
      />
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
          helperText={`Al massimo ${/^\d+$/.test(form.contextParagraphs.trim()) ? form.contextParagraphs.trim() : "N"} paragrafi finali della scena precedente, entro ~800 token.`}
        />
        <Alert severity="info" role="note">
          Soglia e cicli valgono per «Write + Review» con Auto-Refine; i criteri pesati entrano
          nella rubrica del Revisore.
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
