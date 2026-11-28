import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { BibleCategory } from "../../lib/backend";
import { UnsavedFormGuard } from "../unsaved/UnsavedFormGuard";
import { useBibleStore, type BibleTarget } from "../../stores/bibleStore";
import { RelationsEditor } from "./RelationsEditor";
import {
  CATEGORY_SINGULAR,
  FIELDS,
  parseDetails,
  relationKindLabel,
  relationsOf,
  sameDetails,
  serializeDetails,
  validateEntry,
  type DetailsForm,
  type EntryCategory,
} from "./schema";

interface Form {
  name: string;
  summary: string;
  details: DetailsForm;
}

/** Entry editor: name, summary and the structured details of its category. */
export function BibleEditor({ target }: { target: NonNullable<BibleTarget> }) {
  const entries = useBibleStore((s) => s.entries);
  const save = useBibleStore((s) => s.save);
  const remove = useBibleStore((s) => s.remove);
  const setDirty = useBibleStore((s) => s.setDirty);

  const existing = "id" in target ? (entries.find((e) => e.id === target.id) ?? null) : null;
  const category: EntryCategory | null = existing
    ? (existing.category as EntryCategory)
    : "create" in target
      ? target.create
      : null;
  const selfId = existing?.id ?? "";

  // What is stored: the form is dirty when it differs from this.
  const baseline = useMemo<Form>(
    () => ({
      name: existing?.name ?? "",
      summary: existing?.summary ?? "",
      details: parseDetails(category ?? BibleCategory.BibleLore, existing?.details),
    }),
    [existing, category],
  );
  const [form, setForm] = useState<Form>(baseline);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const dirty =
    category !== null &&
    (form.name !== baseline.name ||
      form.summary !== baseline.summary ||
      !sameDetails(category, form.details, baseline.details));

  useEffect(() => {
    setDirty(dirty);
  }, [dirty, setDirty]);
  useEffect(() => () => setDirty(false), [setDirty]);

  if (category === null) {
    return (
      <Alert severity="warning" role="alert" sx={{ m: 2 }}>
        Scheda non trovata: potrebbe essere stata eliminata.
      </Alert>
    );
  }

  const characters = entries.filter((e) => e.category === BibleCategory.BibleCharacter);
  const inverse =
    category === BibleCategory.BibleCharacter && selfId
      ? characters
          .filter((c) => c.id !== selfId)
          .flatMap((c) =>
            relationsOf(c.details)
              .filter((r) => r.targetId === selfId)
              .map((r) => ({ from: c, relation: r })),
          )
      : [];

  const edit = (patch: Partial<Form>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const editDetails = (patch: Partial<DetailsForm>) =>
    edit({ details: { ...form.details, ...patch } });

  /** Validates and saves; true when the entry is stored (errors stay in the form). */
  const onSave = async (): Promise<boolean> => {
    const problems = validateEntry(form.name, category, form.details, selfId);
    setErrors(problems);
    if (problems.length > 0) return false;
    setSaving(true);
    const r = await save({
      id: selfId,
      category,
      name: form.name,
      summary: form.summary,
      details: serializeDetails(category, form.details),
    });
    setSaving(false);
    if ("error" in r) {
      setErrors([r.error]);
      return false;
    }
    setSaved(true);
    return true;
  };

  const onDelete = async () => {
    setDeleteError(null);
    const error = await remove(selfId);
    if (error === null) setConfirmDelete(false);
    else setDeleteError(error);
  };

  return (
    <Box
      component="form"
      aria-label={existing ? `Scheda «${existing.name}»` : `Nuovo ${CATEGORY_SINGULAR[category]}`}
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
      sx={{ p: 2, maxWidth: 820 }}
      noValidate
    >
      <UnsavedFormGuard
        id="bible-entry"
        label="la scheda della Story Bible"
        dirty={dirty}
        isValid={() => validateEntry(form.name, category, form.details, selfId).length === 0}
        save={onSave}
      />
      <Stack spacing={2}>
        <Typography variant="h6" component="h2">
          {existing ? existing.name : `Nuovo ${CATEGORY_SINGULAR[category]}`}
        </Typography>
        <TextField
          label="Nome"
          required
          size="small"
          value={form.name}
          onChange={(e) => edit({ name: e.target.value })}
          error={errors.some((m) => m.startsWith("Il nome"))}
        />
        <TextField
          label="Sintesi"
          size="small"
          multiline
          minRows={2}
          value={form.summary}
          onChange={(e) => edit({ summary: e.target.value })}
          helperText="Entra nel contesto di ogni scena che porta questa scheda."
        />
        {FIELDS[category].map((def) => (
          <TextField
            key={def.key}
            label={def.label}
            size="small"
            multiline={def.multiline}
            minRows={def.multiline ? 2 : undefined}
            value={form.details.fields[def.key] ?? ""}
            onChange={(e) =>
              editDetails({ fields: { ...form.details.fields, [def.key]: e.target.value } })
            }
          />
        ))}
        {category === BibleCategory.BibleCharacter && (
          <>
            <RelationsEditor
              relations={form.details.relations}
              onChange={(relations) => editDetails({ relations })}
              candidates={characters.filter((c) => c.id !== selfId)}
              allEntries={entries}
            />
            {selfId && (
              <Box component="section" aria-label="Relazioni inverse">
                <Typography variant="subtitle2" component="h3">
                  Relazioni inverse (sola lettura)
                </Typography>
                {inverse.length === 0 ? (
                  <Typography variant="body2" color="text.secondary">
                    Nessun altro personaggio è collegato a questa scheda.
                  </Typography>
                ) : (
                  <Box component="ul" sx={{ m: 0, pl: 3 }}>
                    {inverse.map(({ from, relation }) => (
                      <li key={from.id + relation.kind + relation.note}>
                        <Typography variant="body2">
                          <strong>{from.name}</strong> → {relationKindLabel(relation.kind)}
                          {relation.note ? `: ${relation.note}` : ""}
                        </Typography>
                      </li>
                    ))}
                  </Box>
                )}
              </Box>
            )}
          </>
        )}

        {errors.length > 0 && (
          <Alert severity="error" role="alert">
            {errors.map((m) => (
              <div key={m}>{m}</div>
            ))}
          </Alert>
        )}
        {saved && !dirty && (
          <Alert severity="success" role="status">
            Scheda salvata.
          </Alert>
        )}
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Button
            type="submit"
            variant="contained"
            disabled={saving || (!dirty && Boolean(existing))}
          >
            {existing ? "Salva scheda" : "Crea scheda"}
          </Button>
          {dirty && (
            <Typography variant="caption" color="text.secondary" role="status">
              Modifiche non salvate
            </Typography>
          )}
          <Box sx={{ flex: 1 }} />
          {existing && (
            <Button color="error" onClick={() => setConfirmDelete(true)}>
              Elimina
            </Button>
          )}
        </Stack>
      </Stack>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        aria-labelledby="bible-delete-title"
      >
        <DialogTitle id="bible-delete-title">Eliminare «{existing?.name}»?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            La scheda verrà eliminata definitivamente. Le scene che la usano perdono il tag e la
            scheda non entrerà più nel loro contesto. Le relazioni di altri personaggi verso questa
            scheda resteranno senza destinazione.
          </DialogContentText>
          {deleteError && (
            <Alert severity="error" role="alert" sx={{ mt: 2 }}>
              {deleteError}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(false)}>Annulla</Button>
          <Button color="error" variant="contained" onClick={() => void onDelete()}>
            Elimina
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
