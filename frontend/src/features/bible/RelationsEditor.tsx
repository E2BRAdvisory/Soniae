import { Autocomplete, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import type { BibleEntry } from "../../lib/backend";
import { RELATION_KINDS, relationKindLabel, type Relation } from "./schema";

interface Props {
  relations: Relation[];
  onChange: (next: Relation[]) => void;
  /** Character entries that can be chosen (the entry itself excluded). */
  candidates: BibleEntry[];
  /** Every entry, to name a target that is no longer a candidate. */
  allEntries: BibleEntry[];
}

interface Option {
  id: string;
  name: string;
}

/** Outgoing relations of a character: target (autocomplete over the characters), kind and note. */
export function RelationsEditor({ relations, onChange, candidates, allEntries }: Props) {
  const options: Option[] = candidates.map((c) => ({ id: c.id, name: c.name }));

  const update = (index: number, patch: Partial<Relation>) =>
    onChange(relations.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  const optionFor = (targetId: string): Option | null => {
    if (!targetId) return null;
    const found = options.find((o) => o.id === targetId);
    if (found) return found;
    const any = allEntries.find((e) => e.id === targetId);
    return { id: targetId, name: any ? any.name : "Scheda eliminata" };
  };

  return (
    <Stack spacing={1.5} component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
      <Typography variant="subtitle2" component="legend">
        Relazioni
      </Typography>
      {relations.length === 0 && (
        <Typography variant="body2" color="text.secondary">
          Nessuna relazione. Aggiungine una per collegare questo personaggio a un altro.
        </Typography>
      )}
      {relations.map((r, i) => {
        const known = RELATION_KINDS.some((k) => k.value === r.kind);
        return (
          <Box
            key={i}
            role="group"
            aria-label={`Relazione ${i + 1}`}
            sx={{
              display: "grid",
              gridTemplateColumns: { xs: "1fr", md: "1.4fr 1fr 1.6fr auto" },
              gap: 1,
              alignItems: "start",
            }}
          >
            <Autocomplete
              size="small"
              options={options}
              value={optionFor(r.targetId)}
              getOptionLabel={(o) => o.name}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              onChange={(_e, value) => update(i, { targetId: value?.id ?? "" })}
              noOptionsText="Nessun personaggio"
              renderInput={(params) => (
                <TextField {...params} label="Personaggio collegato" placeholder="Cerca per nome" />
              )}
            />
            <TextField
              select
              size="small"
              label="Tipo"
              value={r.kind}
              onChange={(e) => update(i, { kind: e.target.value })}
              slotProps={{ select: { displayEmpty: true } }}
            >
              <MenuItem value="">
                <em>Non specificato</em>
              </MenuItem>
              {RELATION_KINDS.map((k) => (
                <MenuItem key={k.value} value={k.value}>
                  {k.label}
                </MenuItem>
              ))}
              {!known && r.kind !== "" && (
                <MenuItem value={r.kind}>{relationKindLabel(r.kind)}</MenuItem>
              )}
            </TextField>
            <TextField
              size="small"
              label="Nota"
              value={r.note}
              onChange={(e) => update(i, { note: e.target.value })}
            />
            <Button
              size="small"
              color="error"
              onClick={() => onChange(relations.filter((_x, j) => j !== i))}
              aria-label={`Rimuovi relazione ${i + 1}`}
            >
              Rimuovi
            </Button>
          </Box>
        );
      })}
      <Box>
        <Button
          size="small"
          variant="outlined"
          onClick={() => onChange([...relations, { targetId: "", kind: "", note: "", extra: {} }])}
        >
          Aggiungi relazione
        </Button>
      </Box>
    </Stack>
  );
}
