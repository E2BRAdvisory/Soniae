import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  TextField,
} from "@mui/material";
import { useProjectStore } from "../../stores/projectStore";

/** Asks the title of a new project after the native save dialog chose the file. */
export function NewProjectDialog() {
  const pending = useProjectStore((s) => s.pendingCreate);
  if (!pending) return null;
  // Remounts for every chosen path so the field starts from its suggested title.
  return (
    <NewProjectForm key={pending.path} path={pending.path} suggested={pending.suggestedTitle} />
  );
}

function NewProjectForm({ path, suggested }: { path: string; suggested: string }) {
  const [title, setTitle] = useState(suggested);
  const busy = useProjectStore((s) => s.busy);
  const error = useProjectStore((s) => s.error);
  const createProject = useProjectStore((s) => s.createProject);
  const cancelCreate = useProjectStore((s) => s.cancelCreate);
  const trimmed = title.trim();

  const submit = () => {
    if (trimmed && !busy) void createProject(path, trimmed);
  };

  return (
    <Dialog open onClose={cancelCreate} fullWidth maxWidth="xs" aria-labelledby="new-project-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <DialogTitle id="new-project-title">Nuovo progetto</DialogTitle>
        <DialogContent>
          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label="Titolo del progetto"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            helperText={path}
            slotProps={{ formHelperText: { sx: { wordBreak: "break-all" } } }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={cancelCreate}>Annulla</Button>
          <Button type="submit" variant="contained" disabled={!trimmed || busy}>
            Crea
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
