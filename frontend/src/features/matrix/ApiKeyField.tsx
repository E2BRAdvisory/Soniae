import { useState } from "react";
import { Alert, Box, Button, Stack, TextField, Typography } from "@mui/material";
import { isFailure, useMatrixStore } from "../../stores/matrixStore";

/**
 * API key of a provider. The key lives only in this field until it is sent: it
 * goes straight to the backend (keyring) and the field is emptied on success.
 * It is never put in a store, in localStorage, in a log or in a message.
 */
export function ApiKeyField({ providerId, hasKey }: { providerId: string; hasKey: boolean }) {
  const setApiKey = useMatrixStore((s) => s.setApiKey);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ severity: "success" | "error"; text: string } | null>(
    null,
  );

  const send = async (key: string, okText: string) => {
    setBusy(true);
    setMessage(null);
    const r = await setApiKey(providerId, key);
    setBusy(false);
    if (isFailure(r)) {
      setMessage({ severity: "error", text: r.error });
      return;
    }
    setValue("");
    setMessage({ severity: "success", text: okText });
  };

  return (
    <Box
      component="form"
      aria-label="Chiave API"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() !== "") void send(value, "Chiave salvata nel portachiavi del sistema.");
      }}
    >
      <Stack spacing={1}>
        <Typography variant="subtitle2" component="h3">
          Chiave API
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {hasKey
            ? "Una chiave è già salvata nel portachiavi del sistema: non viene mai mostrata."
            : "La chiave viene salvata solo nel portachiavi del sistema. I provider locali non ne hanno bisogno."}
        </Typography>
        <Stack
          direction={{ xs: "column", sm: "row" }}
          spacing={1}
          sx={{ alignItems: "flex-start" }}
        >
          <TextField
            label="Chiave API"
            type="password"
            size="small"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoComplete="off"
            slotProps={{ htmlInput: { spellCheck: false, autoCapitalize: "off" } }}
            sx={{ flex: 1, minWidth: 220 }}
          />
          <Button type="submit" variant="contained" disabled={busy || value.trim() === ""}>
            Salva chiave
          </Button>
          <Button
            variant="outlined"
            color="warning"
            disabled={busy || !hasKey}
            onClick={() => void send("", "Chiave rimossa.")}
          >
            Rimuovi chiave
          </Button>
        </Stack>
        {message && (
          <Alert
            severity={message.severity}
            role={message.severity === "error" ? "alert" : "status"}
          >
            {message.text}
          </Alert>
        )}
      </Stack>
    </Box>
  );
}
