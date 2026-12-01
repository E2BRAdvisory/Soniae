/**
 * «Proposta AI» (ADR 0003, FR-03.2): the AI text next to the author's draft.
 *
 * Rendering budget (NFR, < 16 ms per batch): the streamed text is written
 * straight into a DOM text node from a store subscription, so React does not
 * render per batch; the store itself is updated at most once per animation
 * frame. React renders again only when the job changes state; the throughput
 * line ticks on its own timer. The finished proposal is shown as formatted
 * Markdown.
 */
import { lazy, useEffect, useRef, useState, type RefObject } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Stack,
  Tab,
  Tabs,
  Typography,
} from "@mui/material";
import { useShallow } from "zustand/react/shallow";
import { LazyBoundary, LoadingFallback } from "../../app/lazy";
import { AppService } from "../../lib/backend";
import { messageForCode, userMessage, type ErrorCode } from "../../lib/errors";
import {
  CANCELED_TEXT,
  PARTIAL_TEXT,
  usePipelineStore,
  type JobError,
  type PipelineStateSnapshot,
} from "../../stores/pipelineStore";
import { createParagraphWriter } from "./paragraphWriter";
import { stageLabel, throughputText } from "./format";
import { MarkdownView } from "./MarkdownView";

// The diff engine (jsdiff) loads the first time the author opens the «Diff» tab.
const ProposalDiff = lazy(() =>
  import("./ProposalDiff").then((m) => ({ default: m.ProposalDiff })),
);

const MODEL_MATRIX_CODES: ReadonlySet<ErrorCode> = new Set([
  "role_not_configured",
  "auth",
  "provider_unavailable",
  "keyring_unavailable",
]);

const HINTS: Partial<Record<ErrorCode, string>> = {
  review_invalid_json:
    "Suggerimento: nella Model Matrix scegli per il Revisore un modello più capace nel JSON, oppure alza i suoi token massimi di output. Il testo del Writer resta qui sotto.",
  reasoning_exhausted:
    "Suggerimento: nella Model Matrix imposta lo sforzo di ragionamento del Writer su «none», oppure aumenta i token massimi di output.",
  context_overflow:
    "Suggerimento: scollega alcune schede della Story Bible dalla scena, riduci i token massimi di output del Writer nella Model Matrix oppure scegli un modello con una finestra di contesto più ampia.",
  invalid_input: "Manca il beat della scena: scrivilo nell'Inspector e riprova.",
  context_length:
    "Suggerimento: riduci i paragrafi di contesto o le schede collegate, oppure scegli un modello con una finestra più ampia.",
};

/** Writes the streamed field into paragraph text nodes, outside React's render cycle. */
function StreamingText({
  sceneId,
  field,
  scrollRef,
  stickRef,
}: {
  sceneId: string;
  field: "proposal" | "reasoning";
  scrollRef?: RefObject<HTMLElement | null>;
  stickRef?: RefObject<boolean>;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const writer = createParagraphWriter(host);
    let last = "";
    const apply = (s: PipelineStateSnapshot) => {
      const text = s.byScene[sceneId]?.[field] ?? "";
      if (text === last) return;
      last = text;
      writer.write(text);
      const scroller = scrollRef?.current;
      if (scroller && stickRef?.current) scroller.scrollTop = scroller.scrollHeight;
    };
    apply(usePipelineStore.getState());
    const off = usePipelineStore.subscribe(apply);
    return () => {
      off();
      writer.dispose();
    };
  }, [sceneId, field, scrollRef, stickRef]);
  return (
    <Box
      ref={hostRef}
      sx={{
        whiteSpace: "pre-wrap",
        overflowWrap: "anywhere",
        fontFamily: 'Georgia, Cambria, "Times New Roman", Times, serif',
        fontSize: 17,
        lineHeight: 1.7,
      }}
    />
  );
}

function ProposalMarkdown({ sceneId }: { sceneId: string }) {
  const text = usePipelineStore((s) => s.byScene[sceneId]?.proposal ?? "");
  return <MarkdownView text={text} />;
}

/** Throughput line: refreshed twice a second while the job runs, final total after. */
function Throughput({ sceneId }: { sceneId: string }) {
  const [now, setNow] = useState(() => Date.now());
  const active = usePipelineStore((s) => {
    const j = s.byScene[sceneId];
    return j?.status === "starting" || j?.status === "running";
  });
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [active]);
  const job = usePipelineStore.getState().byScene[sceneId];
  if (!job) return null;
  const text = throughputText(job, job.proposal.length, now);
  if (!text) return null;
  return (
    <Typography variant="caption" color="text.secondary" role="status" aria-label="Velocità">
      {text}
    </Typography>
  );
}

export function JobErrorAlert({ error }: { error: JobError }) {
  const [menuError, setMenuError] = useState<string | null>(null);
  const openMatrix = async () => {
    setMenuError(null);
    try {
      await AppService.OpenModelMatrix();
    } catch (err) {
      setMenuError(userMessage(err));
    }
  };
  const hint = HINTS[error.code];
  return (
    <Alert
      severity="error"
      role="alert"
      action={
        MODEL_MATRIX_CODES.has(error.code) ? (
          <Button color="inherit" size="small" onClick={() => void openMatrix()}>
            Apri Model Matrix
          </Button>
        ) : undefined
      }
    >
      <Typography variant="body2">{messageForCode(error.code)}</Typography>
      {hint && (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {hint}
        </Typography>
      )}
      {error.code === "provider_bad_request" && error.message && (
        <Typography variant="caption" component="p" sx={{ mt: 0.5, overflowWrap: "anywhere" }}>
          Dettaglio: {error.message}
        </Typography>
      )}
      {menuError && (
        <Typography variant="caption" component="p" role="alert" sx={{ mt: 0.5 }}>
          {menuError}
        </Typography>
      )}
    </Alert>
  );
}

/** Center-right panel of the manuscript view while a scene has a job. */
export function ProposalPane({ sceneId }: { sceneId: string }) {
  const job = usePipelineStore(
    useShallow((s) => {
      const j = s.byScene[sceneId];
      if (!j) return null;
      // Everything but the streamed text: it changes per frame and is drawn without React.
      const { proposal, reasoning, ...meta } = j;
      return { ...meta, hasText: proposal.length > 0, hasReasoning: reasoning.length > 0 };
    }),
  );
  const generate = usePipelineStore((s) => s.generate);
  const stop = usePipelineStore((s) => s.stop);
  const accept = usePipelineStore((s) => s.accept);
  const discard = usePipelineStore((s) => s.discard);
  const cancelOverwrite = usePipelineStore((s) => s.cancelOverwrite);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const [copied, setCopied] = useState<"ok" | "error" | null>(null);
  const [tab, setTab] = useState<"text" | "diff">("text");

  if (!job) return null;
  const active = job.status === "starting" || job.status === "running";

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        usePipelineStore.getState().byScene[sceneId]?.proposal ?? "",
      );
      setCopied("ok");
    } catch {
      setCopied("error");
    }
  };

  return (
    <Box
      component="section"
      aria-label="Proposta AI"
      sx={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}
    >
      <Stack
        direction="row"
        spacing={1.5}
        sx={{ alignItems: "center", px: 2, py: 1, flexWrap: "wrap", rowGap: 0.5 }}
      >
        <Typography variant="subtitle2" component="h3">
          Proposta AI
        </Typography>
        <Chip
          size="small"
          role="status"
          label={stageLabel(job)}
          color={
            job.status === "failed"
              ? "error"
              : job.status === "completed"
                ? job.partial
                  ? "warning"
                  : "success"
                : "default"
          }
          icon={active ? <CircularProgress size={12} aria-hidden /> : undefined}
        />
        <Throughput sceneId={sceneId} />
        {job.model && (
          <Typography variant="caption" color="text.secondary">
            {job.model}
          </Typography>
        )}
      </Stack>

      {job.status === "completed" && (
        <Tabs
          value={tab}
          onChange={(_e, v: "text" | "diff") => setTab(v)}
          aria-label="Vista della proposta"
          sx={{ minHeight: 36, px: 1, "& .MuiTab-root": { minHeight: 36, py: 0 } }}
        >
          <Tab value="text" label="Testo" id="proposal-tab-text" aria-controls="proposal-panel" />
          <Tab value="diff" label="Diff" id="proposal-tab-diff" aria-controls="proposal-panel" />
        </Tabs>
      )}

      <Box
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        sx={{ flex: 1, minHeight: 0, overflow: "auto", px: 2, pb: 2 }}
        aria-busy={active}
        role={job.status === "completed" ? "tabpanel" : undefined}
        id={job.status === "completed" ? "proposal-panel" : undefined}
        aria-labelledby={job.status === "completed" ? `proposal-tab-${tab}` : undefined}
      >
        <Stack spacing={1.5}>
          {job.status === "canceled" && (
            <Alert severity="info" role="status">
              {CANCELED_TEXT}
            </Alert>
          )}
          {(job.status === "failed" || job.status === "completed") && job.error && (
            <JobErrorAlert error={job.error} />
          )}
          {job.status === "completed" && job.partial && (
            <Alert severity="warning" role="status">
              {PARTIAL_TEXT}
            </Alert>
          )}
          {job.actionError && (
            <Alert
              severity={job.staleBase || job.confirmOverwrite ? "warning" : "error"}
              role="alert"
              action={
                job.confirmOverwrite ? (
                  <>
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => void accept(sceneId, { overwriteLocal: true })}
                    >
                      Accetta e sostituisci
                    </Button>
                    <Button color="inherit" size="small" onClick={() => cancelOverwrite(sceneId)}>
                      Annulla
                    </Button>
                  </>
                ) : undefined
              }
            >
              {job.actionError}
            </Alert>
          )}
          {job.status === "completed" && job.truncated && (
            <Alert severity="warning" role="status">
              Il modello si è fermato per il limite di token di output: il testo è incompleto. Puoi
              accettarlo comunque o rigenerare alzando i token massimi nella Model Matrix.
            </Alert>
          )}
          {job.hasReasoning && (
            <Box
              component="details"
              sx={{ color: "text.secondary", "& summary": { cursor: "pointer", mb: 0.5 } }}
            >
              <summary>Ragionamento del modello</summary>
              <Box sx={{ fontSize: 14, maxHeight: 220, overflow: "auto" }}>
                <StreamingText sceneId={sceneId} field="reasoning" />
              </Box>
            </Box>
          )}
          {active && (
            <>
              {!job.hasText && (
                <Typography variant="body2" color="text.secondary">
                  {job.firstChunkAt === null
                    ? "In attesa del modello…"
                    : "Il modello sta ragionando…"}
                </Typography>
              )}
              <StreamingText
                key={job.iteration}
                sceneId={sceneId}
                field="proposal"
                scrollRef={scrollRef}
                stickRef={stickRef}
              />
            </>
          )}
          {job.status === "completed" &&
            (tab === "diff" ? (
              <LazyBoundary fallback={<LoadingFallback />}>
                <ProposalDiff sceneId={sceneId} />
              </LazyBoundary>
            ) : (
              <ProposalMarkdown sceneId={sceneId} />
            ))}
        </Stack>
      </Box>

      <Stack
        direction="row"
        spacing={1}
        sx={{ px: 2, py: 1, borderTop: 1, borderColor: "divider", flexWrap: "wrap", rowGap: 1 }}
      >
        {active && (
          <Button
            size="small"
            color="error"
            variant="outlined"
            disabled={job.stopping}
            onClick={() => void stop(sceneId)}
          >
            {job.stopping ? "Interruzione in corso…" : "Stop"}
          </Button>
        )}
        {job.status === "completed" && (
          <>
            <Button
              size="small"
              variant="contained"
              disabled={job.accepting || job.staleBase}
              onClick={() => void accept(sceneId)}
            >
              {job.accepting
                ? "Accettazione…"
                : job.partial
                  ? "Accetta proposta parziale"
                  : "Accetta proposta"}
            </Button>
            <Button size="small" disabled={job.accepting} onClick={() => discard(sceneId)}>
              Scarta
            </Button>
            <Button size="small" disabled={job.accepting} onClick={() => void generate(job.mode)}>
              Rigenera
            </Button>
            <Button size="small" onClick={() => void copy()}>
              Copia proposta
            </Button>
          </>
        )}
        {(job.status === "failed" || job.status === "canceled") && (
          <>
            <Button size="small" variant="contained" onClick={() => void generate(job.mode)}>
              Rigenera
            </Button>
            <Button size="small" onClick={() => discard(sceneId)}>
              Chiudi
            </Button>
          </>
        )}
        {copied && (
          <Typography
            variant="caption"
            role="status"
            color={copied === "ok" ? "text.secondary" : "error"}
            sx={{ alignSelf: "center" }}
          >
            {copied === "ok"
              ? "Proposta copiata negli appunti."
              : "Impossibile copiare: seleziona il testo a mano."}
          </Typography>
        )}
      </Stack>
    </Box>
  );
}
