import { useState } from "react";
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import type { ProjectMeta } from "../../lib/backend";
import { useProjectMetaStore } from "../../stores/projectMetaStore";
import { useProjectStore } from "../../stores/projectStore";
import { UnsavedFormGuard } from "../unsaved/UnsavedFormGuard";
import { OTHER, POV_OPTIONS, TENSE_OPTIONS, fromChoice, toChoice, type Choice } from "./options";

interface Form {
  title: string;
  genre: string;
  logline: string;
  tone: string;
  pov: Choice;
  tense: Choice;
  styleGuide: string;
}

function toForm(m: ProjectMeta): Form {
  return {
    title: m.title,
    genre: m.genre,
    logline: m.logline,
    tone: m.tone,
    pov: toChoice(m.pov, POV_OPTIONS),
    tense: toChoice(m.tense, TENSE_OPTIONS),
    styleGuide: m.styleGuide,
  };
}

function fromForm(m: ProjectMeta, f: Form): ProjectMeta {
  return {
    ...m,
    title: f.title.trim(),
    genre: f.genre,
    logline: f.logline,
    tone: f.tone,
    pov: fromChoice(f.pov),
    tense: fromChoice(f.tense),
    styleGuide: f.styleGuide,
  };
}

function sameMeta(a: ProjectMeta, b: ProjectMeta): boolean {
  return (
    a.title === b.title &&
    a.genre === b.genre &&
    a.logline === b.logline &&
    a.tone === b.tone &&
    a.pov === b.pov &&
    a.tense === b.tense &&
    a.styleGuide === b.styleGuide
  );
}

interface ChoiceFieldProps {
  label: string;
  options: readonly string[];
  value: Choice;
  onChange: (c: Choice) => void;
  customLabel: string;
  invalid: boolean;
}

function ChoiceField({ label, options, value, onChange, customLabel, invalid }: ChoiceFieldProps) {
  return (
    <Stack spacing={1}>
      <TextField
        select
        size="small"
        label={label}
        value={value.choice}
        onChange={(e) => onChange({ ...value, choice: e.target.value })}
        slotProps={{ select: { displayEmpty: true } }}
      >
        <MenuItem value="">
          <em>Non specificato</em>
        </MenuItem>
        {options.map((o) => (
          <MenuItem key={o} value={o}>
            {o}
          </MenuItem>
        ))}
        <MenuItem value={OTHER}>Altro</MenuItem>
      </TextField>
      {value.choice === OTHER && (
        <TextField
          size="small"
          label={customLabel}
          value={value.custom}
          error={invalid}
          helperText={invalid ? "Scrivi il valore o scegli un'altra voce." : undefined}
          onChange={(e) => onChange({ ...value, custom: e.target.value })}
        />
      )}
    </Stack>
  );
}

/**
 * Project metadata. Saved with an explicit button, not a debounce: the title
 * must not be empty and a half-typed title should never reach the backend,
 * the top bar and the recent projects list.
 */
export function MetaForm({ meta }: { meta: ProjectMeta }) {
  const saveMeta = useProjectMetaStore((s) => s.saveMeta);
  const [form, setForm] = useState<Form>(() => toForm(meta));
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const next = fromForm(meta, form);
  const dirty = !sameMeta(next, meta);
  const set = (patch: Partial<Form>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };

  const povInvalid = form.pov.choice === OTHER && form.pov.custom.trim() === "";
  const tenseInvalid = form.tense.choice === OTHER && form.tense.custom.trim() === "";

  const valid = next.title !== "" && !povInvalid && !tenseInvalid;

  /** Validates and saves; true when the metadata are stored (errors stay in the form). */
  const onSave = async (): Promise<boolean> => {
    const problems: string[] = [];
    if (next.title === "") problems.push("Il titolo è obbligatorio.");
    if (povInvalid) problems.push("Indica il punto di vista.");
    if (tenseInvalid) problems.push("Indica il tempo verbale.");
    setErrors(problems);
    if (problems.length > 0) return false;
    setSaving(true);
    const r = await saveMeta(next);
    setSaving(false);
    if ("error" in r) {
      setErrors([r.error]);
      return false;
    }
    useProjectStore.getState().setTitle(r.meta.title);
    setSaved(true);
    return true;
  };

  // Opening or closing a project, or quitting, asks before this form is lost.

  return (
    <Box
      component="form"
      aria-labelledby="meta-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <UnsavedFormGuard
        id="project-meta"
        label="il progetto (titolo e metadati)"
        dirty={dirty}
        isValid={() => valid}
        save={onSave}
      />
      <Stack spacing={2}>
        <Typography id="meta-title" variant="h6" component="h2">
          Progetto
        </Typography>
        <TextField
          label="Titolo"
          required
          size="small"
          value={form.title}
          error={errors.some((m) => m.startsWith("Il titolo"))}
          onChange={(e) => set({ title: e.target.value })}
        />
        <TextField
          label="Genere"
          size="small"
          value={form.genre}
          onChange={(e) => set({ genre: e.target.value })}
        />
        <TextField
          label="Logline"
          size="small"
          multiline
          minRows={2}
          value={form.logline}
          onChange={(e) => set({ logline: e.target.value })}
          helperText="Il racconto in una o due frasi."
        />
        <TextField
          label="Tono di voce"
          size="small"
          value={form.tone}
          onChange={(e) => set({ tone: e.target.value })}
        />
        <ChoiceField
          label="Punto di vista"
          options={POV_OPTIONS}
          value={form.pov}
          onChange={(pov) => set({ pov })}
          customLabel="Punto di vista (testo libero)"
          invalid={povInvalid && errors.length > 0}
        />
        <ChoiceField
          label="Tempo verbale"
          options={TENSE_OPTIONS}
          value={form.tense}
          onChange={(tense) => set({ tense })}
          customLabel="Tempo verbale (testo libero)"
          invalid={tenseInvalid && errors.length > 0}
        />
        <TextField
          label="Guida di stile"
          size="small"
          multiline
          minRows={4}
          value={form.styleGuide}
          onChange={(e) => set({ styleGuide: e.target.value })}
          helperText="Regole di stile che il Writer segue in ogni scena."
        />
        {errors.length > 0 && (
          <Alert severity="error" role="alert">
            {errors.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </Alert>
        )}
        {saved && !dirty && (
          <Alert severity="success" role="status">
            Progetto salvato.
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Button type="submit" variant="contained" disabled={saving || !dirty}>
            Salva progetto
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
