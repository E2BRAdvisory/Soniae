import { useMemo, useState } from "react";
import {
  Box,
  Button,
  List,
  ListItemButton,
  ListItemText,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useBibleStore } from "../../stores/bibleStore";
import { CATEGORIES, CATEGORY_LABEL, CATEGORY_SINGULAR } from "./schema";

function normalizeText(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Entries grouped by category, with a local search on the name. */
export function BibleList() {
  const entries = useBibleStore((s) => s.entries);
  const target = useBibleStore((s) => s.target);
  const select = useBibleStore((s) => s.select);
  const categoryFilter = useBibleStore((s) => s.categoryFilter);
  const setCategoryFilter = useBibleStore((s) => s.setCategoryFilter);
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const q = normalizeText(query.trim());
    return CATEGORIES.filter((c) => categoryFilter === null || c === categoryFilter).map(
      (category) => ({
        category,
        items: entries.filter(
          (e) => e.category === category && (q === "" || normalizeText(e.name).includes(q)),
        ),
      }),
    );
  }, [entries, query, categoryFilter]);

  const selectedId = target && "id" in target ? target.id : null;
  const creating = target && "create" in target ? target.create : null;

  return (
    <Stack sx={{ height: "100%", minHeight: 0 }}>
      <Box sx={{ p: 1.5 }}>
        <TextField
          size="small"
          fullWidth
          type="search"
          label="Cerca per nome"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {categoryFilter !== null && (
          <Stack
            direction="row"
            spacing={1}
            sx={{ alignItems: "center", justifyContent: "space-between", mt: 1 }}
          >
            <Typography variant="caption" color="text.secondary" role="status">
              Filtro: {CATEGORY_LABEL[categoryFilter]}
            </Typography>
            <Button size="small" onClick={() => setCategoryFilter(null)}>
              Mostra tutte
            </Button>
          </Stack>
        )}
      </Box>
      <Box sx={{ flex: 1, minHeight: 0, overflow: "auto", px: 1, pb: 2 }}>
        {groups.map(({ category, items }) => (
          <Box
            key={category}
            component="section"
            aria-labelledby={`bible-group-${category}`}
            sx={{ mb: 1.5 }}
          >
            <Stack
              direction="row"
              sx={{ alignItems: "center", justifyContent: "space-between", px: 1 }}
            >
              <Typography
                id={`bible-group-${category}`}
                variant="subtitle2"
                component="h3"
                color="text.secondary"
              >
                {CATEGORY_LABEL[category]}
              </Typography>
              <Button
                size="small"
                aria-label={`Nuovo ${CATEGORY_SINGULAR[category]}`}
                aria-pressed={creating === category}
                onClick={() => select({ create: category })}
              >
                Nuovo
              </Button>
            </Stack>
            {items.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ px: 1, py: 0.5 }}>
                {query.trim() ? "Nessun risultato." : "Nessuna scheda."}
              </Typography>
            ) : (
              <List dense disablePadding aria-labelledby={`bible-group-${category}`}>
                {items.map((entry) => (
                  <ListItemButton
                    key={entry.id}
                    selected={entry.id === selectedId}
                    aria-current={entry.id === selectedId ? "true" : undefined}
                    onClick={() => select({ id: entry.id })}
                  >
                    <ListItemText
                      primary={entry.name}
                      secondary={entry.summary || undefined}
                      slotProps={{ secondary: { noWrap: true } }}
                    />
                  </ListItemButton>
                ))}
              </List>
            )}
          </Box>
        ))}
      </Box>
    </Stack>
  );
}
