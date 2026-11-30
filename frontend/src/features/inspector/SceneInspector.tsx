import { useEffect, useState } from "react";
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  SvgIcon,
  type SvgIconProps,
  TextField,
  Typography,
} from "@mui/material";
import { SceneStatus } from "../../lib/backend";
import { openBibleEntry } from "../../app/viewActions";
import { useBibleStore } from "../../stores/bibleStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore, type BeatStatus } from "../../stores/sceneStore";
import { CATEGORY_LABEL, type EntryCategory } from "../bible/schema";
import { STATUS_LABEL } from "../navigator/labels";
import { GenerateButton } from "../proposal/GenerateButton";
import { useGenerateBlocker } from "../proposal/useGenerateBlocker";
import { StartNotice } from "../proposal/StartNotice";
import { ApproveSection } from "../reviewer/ApproveSection";
import { ReviewerPanel } from "../reviewer/ReviewerPanel";
import { RevisionList } from "./RevisionList";

const STATUSES = [
  SceneStatus.StatusDraft,
  SceneStatus.StatusInReview,
  SceneStatus.StatusNeedsRevision,
  SceneStatus.StatusApproved,
] as const;

const BEAT_LABEL: Record<BeatStatus, string> = {
  saved: "Beat salvato",
  saving: "Salvataggio del beat…",
  dirty: "Beat non ancora salvato",
  error: "Errore",
};

/** Delete icon of a tag chip: MUI injects onClick and className, so they must reach the svg. */
function RemoveIcon({ name, ...props }: SvgIconProps & { name: string }) {
  return (
    <SvgIcon {...props} titleAccess={`Rimuovi il tag ${name}`}>
      <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm5 13.6L15.6 17 12 13.4 8.4 17 7 15.6 10.6 12 7 8.4 8.4 7l3.6 3.6L15.6 7 17 8.4 13.4 12l3.6 3.6Z" />
    </SvgIcon>
  );
}

/** Inspector of the open scene: title, beat, status, Story Bible tags and revisions. */
export function SceneInspector() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const node = useSceneStore((s) => s.node);
  const loadStatus = useSceneStore((s) => s.loadStatus);
  const revisionsVersion = useSceneStore((s) => s.revisionsVersion);
  const loadRevisions = useRevisionsStore((s) => s.load);

  useEffect(() => {
    if (sceneId && loadStatus === "ready") void loadRevisions(sceneId);
  }, [sceneId, loadStatus, revisionsVersion, loadRevisions]);

  if (loadStatus === "loading") {
    return (
      <Stack direction="row" spacing={1} sx={{ p: 2, alignItems: "center" }}>
        <CircularProgress size={16} />
        <Typography variant="body2">Caricamento…</Typography>
      </Stack>
    );
  }
  if (!node || loadStatus !== "ready") return null;

  return (
    <Stack spacing={2.5} sx={{ p: 2 }}>
      <Typography variant="overline" color="text.secondary" component="p">
        Scena
      </Typography>
      <TitleField key={`${node.id}:${node.title}`} />
      <BeatField key={node.id} />
      <GenerateSection />
      <ReviewerPanel />
      <ApproveSection />
      <StatusField />
      <BibleTags />
      <Box component="section" aria-labelledby="inspector-revisions">
        <Typography id="inspector-revisions" variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
          Revisioni
        </Typography>
        <RevisionList />
      </Box>
      <MetaError />
    </Stack>
  );
}

/** «Genera» next to the beat, with the reason when it cannot start. */
function GenerateSection() {
  const blocker = useGenerateBlocker();
  return (
    <Stack spacing={1}>
      <GenerateButton fullWidth />
      {blocker && (
        <Typography variant="caption" color="text.secondary">
          {blocker}
        </Typography>
      )}
      <StartNotice />
    </Stack>
  );
}

function MetaError() {
  const error = useSceneStore((s) => s.metaError);
  const clear = useSceneStore((s) => s.clearMetaError);
  if (!error) return null;
  return (
    <Alert severity="error" role="alert" onClose={clear}>
      {error}
    </Alert>
  );
}

function TitleField() {
  const node = useSceneStore((s) => s.node);
  const saveTitle = useSceneStore((s) => s.saveTitle);
  const [value, setValue] = useState(node?.title ?? "");
  const [empty, setEmpty] = useState(false);

  const commit = () => {
    const t = value.trim();
    if (t === "") {
      setEmpty(true);
      return;
    }
    setEmpty(false);
    if (t !== node?.title) void saveTitle(t);
  };

  return (
    <TextField
      label="Titolo della scena"
      size="small"
      value={value}
      error={empty}
      helperText={empty ? "Il titolo non può essere vuoto." : undefined}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit();
      }}
    />
  );
}

function BeatField() {
  const stored = useSceneStore((s) => s.node?.beatPrompt ?? "");
  const status = useSceneStore((s) => s.beatStatus);
  const error = useSceneStore((s) => s.beatError);
  const setBeat = useSceneStore((s) => s.setBeat);
  const flushBeat = useSceneStore((s) => s.flushBeat);
  const [value, setValue] = useState(stored);

  return (
    <Stack spacing={0.5}>
      <TextField
        label="Beat"
        size="small"
        multiline
        minRows={4}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setBeat(e.target.value);
        }}
        onBlur={() => void flushBeat()}
        helperText="Cosa deve accadere in questa scena: guida la generazione."
      />
      <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
        <Typography
          variant="caption"
          role="status"
          aria-live="polite"
          color={status === "error" ? "error" : "text.secondary"}
        >
          {BEAT_LABEL[status]}
          {status === "error" && error ? `: ${error}` : ""}
        </Typography>
        {status === "error" && (
          <Button size="small" onClick={() => void flushBeat()}>
            Riprova
          </Button>
        )}
      </Stack>
    </Stack>
  );
}

function StatusField() {
  const status = useSceneStore((s) => s.node?.status ?? SceneStatus.StatusDraft);
  const setStatus = useSceneStore((s) => s.setStatus);
  const [confirm, setConfirm] = useState(false);

  return (
    <>
      <TextField
        select
        size="small"
        label="Stato"
        value={status}
        onChange={(e) => {
          const next = e.target.value as SceneStatus;
          if (next === status) return;
          if (next === SceneStatus.StatusApproved) setConfirm(true);
          else void setStatus(next);
        }}
      >
        {STATUSES.map((s) => (
          <MenuItem key={s} value={s}>
            {STATUS_LABEL[s]}
          </MenuItem>
        ))}
      </TextField>
      <Dialog open={confirm} onClose={() => setConfirm(false)} aria-labelledby="approve-title">
        <DialogTitle id="approve-title">Approvare la scena?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Passando ad «Approvata» verrà salvata una versione immutabile del testo corrente, che
            resterà nella cronologia delle revisioni, e il Riassuntore aggiornerà il Rolling Summary
            (come «Approva &amp; Aggiorna Rolling Summary»).
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirm(false)}>Annulla</Button>
          <Button
            variant="contained"
            onClick={() => {
              setConfirm(false);
              void setStatus(SceneStatus.StatusApproved);
            }}
          >
            Approva
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

function BibleTags() {
  const entries = useBibleStore((s) => s.entries);
  const bibleStatus = useBibleStore((s) => s.status);
  const bibleIds = useSceneStore((s) => s.bibleIds);
  const linkBible = useSceneStore((s) => s.linkBible);
  const [inputKey, setInputKey] = useState(0);

  const linked = new Set(bibleIds);
  const available = entries.filter((e) => !linked.has(e.id));

  return (
    <Box component="section" aria-labelledby="inspector-tags">
      <Typography id="inspector-tags" variant="subtitle2" component="h3" sx={{ mb: 0.5 }}>
        Schede della Story Bible
      </Typography>
      <Stack direction="row" useFlexGap sx={{ flexWrap: "wrap", gap: 0.5, mb: 1 }}>
        {bibleIds.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            Nessuna scheda collegata: il Writer non le vedrà.
          </Typography>
        )}
        {bibleIds.map((id) => {
          const entry = entries.find((e) => e.id === id);
          const name = entry?.name ?? (bibleStatus === "ready" ? "Scheda eliminata" : "…");
          return (
            <Chip
              key={id}
              size="small"
              label={name}
              title={
                entry
                  ? `Apri la scheda (${CATEGORY_LABEL[entry.category as EntryCategory]})`
                  : undefined
              }
              onClick={entry ? () => void openBibleEntry(id) : undefined}
              onDelete={() => void linkBible(id, false)}
              deleteIcon={<RemoveIcon name={name} />}
            />
          );
        })}
      </Stack>
      <Autocomplete
        key={inputKey}
        size="small"
        options={available}
        value={null}
        getOptionLabel={(e) => e.name}
        groupBy={(e) => CATEGORY_LABEL[e.category as EntryCategory]}
        noOptionsText="Nessuna scheda disponibile"
        onChange={(_e, entry) => {
          if (!entry) return;
          setInputKey((k) => k + 1);
          void linkBible(entry.id, true);
        }}
        renderInput={(params) => (
          <TextField {...params} label="Aggiungi scheda" placeholder="Cerca per nome" />
        )}
      />
    </Box>
  );
}
