/**
 * Global search dialog (FR-01.4): the input filters as you type (debounced), the arrow keys
 * move through the results and Enter opens the scene. The matched terms the backend wraps
 * in « » are shown highlighted.
 */
import { useEffect, type KeyboardEvent } from "react";
import {
  Alert,
  Box,
  Dialog,
  DialogContent,
  DialogTitle,
  List,
  ListItemButton,
  ListItemText,
  TextField,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import { BRAND } from "../../brand/brand";
import { snippetParts } from "../../lib/search";
import { useSearchStore } from "../../stores/searchStore";

const LIST_ID = "search-results";
const optionId = (i: number) => `search-hit-${i}`;

function Snippet({ text }: { text: string }) {
  return (
    <>
      {snippetParts(text).map((p, i) =>
        p.match ? (
          <Box
            key={i}
            component="mark"
            sx={{
              bgcolor: (t) => alpha(BRAND.amber, t.palette.mode === "dark" ? 0.3 : 0.38),
              color: "inherit",
              borderRadius: 0.5,
              px: 0.25,
            }}
          >
            {p.text}
          </Box>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

export function SearchDialog() {
  const open = useSearchStore((s) => s.open);
  const query = useSearchStore((s) => s.query);
  const results = useSearchStore((s) => s.results);
  const status = useSearchStore((s) => s.status);
  const error = useSearchStore((s) => s.error);
  const selected = useSearchStore((s) => s.selected);
  const jumping = useSearchStore((s) => s.jumping);
  const setQuery = useSearchStore((s) => s.setQuery);
  const close = useSearchStore((s) => s.closeDialog);
  const move = useSearchStore((s) => s.moveSelection);
  const setSelected = useSearchStore((s) => s.setSelected);
  const jump = useSearchStore((s) => s.jump);

  // Keep the keyboard selection in view.
  useEffect(() => {
    if (open) document.getElementById(optionId(selected))?.scrollIntoView?.({ block: "nearest" });
  }, [open, selected, results]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      move(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      move(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const hit = results[selected];
      if (hit && !jumping) void jump(hit);
    }
  };

  const trimmed = query.trim();
  const statusText =
    trimmed === ""
      ? "Scrivi per cercare nei titoli e nel testo delle scene."
      : status === "loading"
        ? "Ricerca in corso…"
        : status === "ready"
          ? results.length === 0
            ? `Nessun risultato per «${trimmed}».`
            : results.length === 1
              ? "1 risultato."
              : `${results.length} risultati.`
          : "";

  return (
    <Dialog
      open={open}
      onClose={close}
      fullWidth
      maxWidth="sm"
      aria-labelledby="search-title"
      slotProps={{ paper: { sx: { alignSelf: "flex-start", mt: "10vh" } } }}
    >
      <DialogTitle id="search-title">Cerca nel manoscritto</DialogTitle>
      <DialogContent>
        <TextField
          autoFocus
          fullWidth
          size="small"
          margin="dense"
          label="Cerca"
          placeholder="Parole nel testo o nel titolo di una scena"
          value={query}
          disabled={jumping}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          slotProps={{
            htmlInput: {
              role: "combobox",
              "aria-expanded": results.length > 0,
              "aria-controls": LIST_ID,
              "aria-autocomplete": "list",
              "aria-activedescendant": results.length > 0 ? optionId(selected) : undefined,
            },
          }}
        />
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 1 }}>
            {error}
          </Alert>
        )}
        <Typography
          variant="caption"
          color="text.secondary"
          role="status"
          component="p"
          sx={{ mt: 1 }}
        >
          {statusText}
        </Typography>
        <List
          id={LIST_ID}
          role="listbox"
          aria-label="Risultati della ricerca"
          dense
          sx={{ maxHeight: "50vh", overflow: "auto", display: results.length ? "block" : "none" }}
        >
          {results.map((hit, i) => (
            <ListItemButton
              key={`${hit.sceneId}:${i}`}
              id={optionId(i)}
              role="option"
              aria-selected={i === selected}
              selected={i === selected}
              disabled={jumping}
              onMouseMove={() => i !== selected && setSelected(i)}
              onClick={() => void jump(hit)}
            >
              <ListItemText
                primary={hit.title}
                secondary={<Snippet text={hit.snippet} />}
                slotProps={{ primary: { sx: { fontWeight: 600 } } }}
              />
            </ListItemButton>
          ))}
        </List>
      </DialogContent>
    </Dialog>
  );
}
