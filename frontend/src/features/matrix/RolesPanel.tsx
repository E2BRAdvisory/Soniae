import { useMemo, useState } from "react";
import { Alert, Box, Button, Stack, Typography } from "@mui/material";
import type { RoleMatrix } from "../../lib/backend";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";
import { RoleCard } from "./RoleCard";
import {
  ROLE_KEYS,
  parseRoleForm,
  sameForms,
  toForms,
  type MatrixForms,
  type RoleForm,
  type RoleFormErrors,
  type RoleKey,
} from "./roleModel";

const NO_MODELS: never[] = [];

/** The role matrix: one explicit «Salva matrice» for the three profiles. */
export function RolesPanel({ matrix }: { matrix: RoleMatrix }) {
  const providers = useMatrixStore((s) => s.providers);
  const models = useMatrixStore((s) => s.models);
  const saveMatrix = useMatrixStore((s) => s.saveMatrix);
  const server = useMemo(() => toForms(matrix), [matrix]);
  const [forms, setForms] = useState<MatrixForms>(server);
  // Last matrix received from the backend. When it changes (our save, or another
  // window) an untouched form follows it; a form with edits is kept and flagged.
  const [base, setBase] = useState<MatrixForms>(server);
  const [outdated, setOutdated] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<RoleKey, RoleFormErrors>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  if (!sameForms(server, base)) {
    setBase(server);
    if (sameForms(forms, base)) {
      setForms(server);
      setOutdated(false);
    } else if (!sameForms(forms, server)) {
      setOutdated(true);
    }
  }

  const dirty = !sameForms(forms, base);
  const change = (key: RoleKey, patch: Partial<RoleForm>) => {
    setSaved(false);
    setForms((f) => ({ ...f, [key]: { ...f[key], ...patch } }));
  };

  const onSave = async () => {
    setFailure(null);
    setSaved(false);
    const ids = new Set(providers.map((p) => p.id));
    const next: Partial<RoleMatrix> = {};
    const errs: Partial<Record<RoleKey, RoleFormErrors>> = {};
    for (const key of ROLE_KEYS) {
      const r = parseRoleForm(key, forms[key], ids);
      if ("errors" in r) errs[key] = r.errors;
      else next[key] = r.profile;
    }
    setErrors(errs);
    if (Object.keys(errs).length > 0) {
      setFailure("Correggi i campi evidenziati prima di salvare.");
      return;
    }
    setBusy(true);
    const r = await saveMatrix(next as RoleMatrix);
    setBusy(false);
    if (isFailure(r)) {
      setFailure(r.error);
      return;
    }
    setOutdated(false);
    setSaved(true);
  };

  return (
    <Box
      component="form"
      aria-labelledby="roles-title"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void onSave();
      }}
    >
      <Stack spacing={2}>
        <Typography id="roles-title" variant="h6" component="h2">
          Matrice dei ruoli
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Ogni ruolo usa un provider e un modello con i propri parametri. Il motore conosce solo i
          ruoli, mai i provider.
        </Typography>
        {outdated && (
          <Alert
            severity="warning"
            role="status"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  setForms(server);
                  setErrors({});
                  setOutdated(false);
                }}
              >
                Ricarica
              </Button>
            }
          >
            La matrice è stata modificata in un'altra finestra: le tue modifiche non salvate sono
            ancora qui.
          </Alert>
        )}
        <Stack direction={{ xs: "column", lg: "row" }} spacing={2} sx={{ alignItems: "stretch" }}>
          {ROLE_KEYS.map((key) => (
            <RoleCard
              key={key}
              roleKey={key}
              form={forms[key]}
              errors={errors[key] ?? {}}
              providers={providers}
              models={models[forms[key].providerId] ?? NO_MODELS}
              onChange={(p) => change(key, p)}
            />
          ))}
        </Stack>
        {failure && (
          <Alert severity="error" role="alert">
            {failure}
          </Alert>
        )}
        {saved && (
          <Alert severity="success" role="status">
            Matrice salvata.
          </Alert>
        )}
        <Box>
          <Button type="submit" variant="contained" disabled={busy || (!dirty && !outdated)}>
            Salva matrice
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
