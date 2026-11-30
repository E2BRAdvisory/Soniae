import { useEffect } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  LinearProgress,
  Link,
  Stack,
  Typography,
} from "@mui/material";
import { Verdict, type ContinuityAlert, type StyleCritique } from "../../lib/backend";
import { openBibleEntry } from "../../app/viewActions";
import { useBibleStore } from "../../stores/bibleStore";
import { usePipelineStore } from "../../stores/pipelineStore";
import { useReviewerStore, type ReviewItem } from "../../stores/reviewerStore";
import { useRevisionsStore } from "../../stores/revisionsStore";
import { useSceneStore } from "../../stores/sceneStore";
import { CATEGORY_LABEL as BIBLE_CATEGORY_LABEL, type EntryCategory } from "../bible/schema";
import {
  CATEGORY_LABEL,
  SCORE_MAX,
  SEVERITY_LABEL,
  SUB_SCORE_LABEL,
  VERDICT_LABEL,
  reportQuotes,
} from "./reviewFormat";

/**
 * Inspector Revisore (FR-03, ADR 0014): the report of the Reviewer on a revision of the
 * open scene. It shows the report of the proposal waiting for a decision, or the newest
 * one. Reports come from ListRevisionReviews and, live, from soniae:reviewer:report.
 * A quote can be highlighted in the editor (a decoration: the text is not touched).
 */
export function ReviewerPanel() {
  const sceneId = useSceneStore((s) => s.sceneId);
  const loadStatus = useSceneStore((s) => s.loadStatus);
  const revisionsVersion = useSceneStore((s) => s.revisionsVersion);
  const load = useReviewerStore((s) => s.load);
  const items = useReviewerStore((s) => s.items);
  const status = useReviewerStore((s) => s.status);
  const error = useReviewerStore((s) => s.error);
  const shownScene = useReviewerStore((s) => s.sceneId);
  const reviewing = usePipelineStore((s) => {
    const j = sceneId ? s.byScene[sceneId] : undefined;
    return !!j && (j.status === "starting" || j.status === "running") && j.stage === "reviewing";
  });
  const pendingRevisionId = usePipelineStore((s) => {
    const j = sceneId ? s.byScene[sceneId] : undefined;
    return j?.status === "completed" ? j.revisionId : "";
  });
  const versions = useRevisionsStore((s) => s.items);

  useEffect(() => {
    if (sceneId && loadStatus === "ready") void load(sceneId);
  }, [sceneId, loadStatus, revisionsVersion, load]);

  // Reports of another scene are never shown while the right ones load.
  const mine = shownScene === sceneId ? items : [];
  const review =
    (pendingRevisionId ? mine.find((r) => r.revisionId === pendingRevisionId) : undefined) ??
    mine[0] ??
    null;
  const version = review ? versions.find((v) => v.id === review.revisionId)?.versionNum : undefined;
  const otherThanProposal =
    !!review && !!pendingRevisionId && review.revisionId !== pendingRevisionId;

  return (
    <Box component="section" aria-labelledby="inspector-reviewer">
      <Stack direction="row" spacing={1} sx={{ alignItems: "baseline", mb: 0.5 }}>
        <Typography id="inspector-reviewer" variant="subtitle2" component="h3">
          Revisore
        </Typography>
        {version !== undefined && (
          <Typography variant="caption" color="text.secondary">
            sulla revisione v{version}
          </Typography>
        )}
      </Stack>

      {reviewing && (
        <Stack spacing={0.5} role="status" sx={{ mb: 1 }}>
          <Typography variant="body2">Il Revisore sta leggendo il testo…</Typography>
          <LinearProgress aria-label="Revisione in corso" />
        </Stack>
      )}
      {status === "loading" && !review && (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <CircularProgress size={14} />
          <Typography variant="body2">Caricamento…</Typography>
        </Stack>
      )}
      {status === "error" && (
        <Alert
          severity="error"
          role="alert"
          action={
            <Button color="inherit" size="small" onClick={() => sceneId && void load(sceneId)}>
              Riprova
            </Button>
          }
        >
          {error}
        </Alert>
      )}
      {status === "ready" && !review && !reviewing && (
        <Typography variant="body2" color="text.secondary">
          Nessun rapporto del Revisore per questa scena. «Write + Review» lo produce dopo la
          scrittura.
        </Typography>
      )}
      {review && (
        <>
          {otherThanProposal && (
            <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
              Questo rapporto riguarda una revisione precedente, non la proposta in corso.
            </Typography>
          )}
          <ReportView review={review} />
        </>
      )}
    </Box>
  );
}

function ReportView({ review }: { review: ReviewItem }) {
  const { report } = review;
  const alerts = report.continuity_alerts ?? [];
  const critiques = report.style_critiques ?? [];
  const instructions = report.rewrite_instructions ?? [];
  const pass = report.verdict === Verdict.VerdictPass;
  const quotes = reportQuotes(report);
  return (
    <Stack spacing={1.5}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap" }}>
        <Typography
          variant="h5"
          component="p"
          aria-label={`Voto ${report.score} su ${SCORE_MAX}`}
          sx={{ fontWeight: 700 }}
        >
          {report.score}/{SCORE_MAX}
        </Typography>
        {report.verdict && (
          <Chip
            size="small"
            label={VERDICT_LABEL[report.verdict]}
            color={pass ? "success" : "warning"}
            aria-label={`Verdetto: ${VERDICT_LABEL[report.verdict]}`}
          />
        )}
      </Stack>

      {report.executive_summary && (
        <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
          {report.executive_summary}
        </Typography>
      )}

      <Box component="ul" aria-label="Voti per criterio" sx={{ m: 0, p: 0, listStyle: "none" }}>
        {(Object.keys(SUB_SCORE_LABEL) as (keyof typeof SUB_SCORE_LABEL)[]).map((k) => {
          const v = report.sub_scores?.[k] ?? 0;
          return (
            <Box component="li" key={k} sx={{ mb: 0.5 }}>
              <Stack direction="row" sx={{ justifyContent: "space-between" }}>
                <Typography variant="caption">{SUB_SCORE_LABEL[k]}</Typography>
                <Typography variant="caption" color="text.secondary">
                  {v}/{SCORE_MAX}
                </Typography>
              </Stack>
              <LinearProgress
                variant="determinate"
                value={Math.min(100, Math.max(0, (v / SCORE_MAX) * 100))}
                aria-label={`${SUB_SCORE_LABEL[k]}: ${v} su ${SCORE_MAX}`}
              />
            </Box>
          );
        })}
      </Box>

      <Section
        title="Avvisi di continuità"
        count={alerts.length}
        emptyText="Nessun avviso di continuità."
      >
        {alerts.map((a, i) => (
          <AlertItem key={`${i}:${a.quote_excerpt}`} alert={a} />
        ))}
      </Section>

      <Section
        title="Critiche di stile"
        count={critiques.length}
        emptyText="Nessuna critica di stile."
      >
        {critiques.map((c, i) => (
          <CritiqueItem key={`${i}:${c.quote_excerpt}`} critique={c} />
        ))}
      </Section>

      {instructions.length > 0 && (
        <Box component="section" aria-labelledby="reviewer-instructions">
          <Typography
            id="reviewer-instructions"
            variant="subtitle2"
            component="h4"
            sx={{ mb: 0.5 }}
          >
            Istruzioni di riscrittura
          </Typography>
          <Box component="ol" sx={{ m: 0, pl: 2.5 }}>
            {instructions.map((t, i) => (
              <Typography
                component="li"
                variant="body2"
                key={`${i}:${t}`}
                sx={{ overflowWrap: "anywhere" }}
              >
                {t}
              </Typography>
            ))}
          </Box>
        </Box>
      )}

      <HighlightControls quotes={quotes} />
    </Stack>
  );
}

function Section({
  title,
  count,
  emptyText,
  children,
}: {
  title: string;
  count: number;
  emptyText: string;
  children: React.ReactNode;
}) {
  const id = `reviewer-${title.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <Box component="section" aria-labelledby={id}>
      <Typography id={id} variant="subtitle2" component="h4" sx={{ mb: 0.5 }}>
        {title} ({count})
      </Typography>
      {count === 0 ? (
        <Typography variant="body2" color="text.secondary">
          {emptyText}
        </Typography>
      ) : (
        <Box component="ul" sx={{ m: 0, p: 0, listStyle: "none" }}>
          {children}
        </Box>
      )}
    </Box>
  );
}

function Quote({ text }: { text: string }) {
  const request = useReviewerStore((s) => s.requestHighlight);
  if (!text.trim()) return null;
  return (
    <Button
      size="small"
      onClick={() => request([text])}
      aria-label={`Evidenzia nel testo: ${text}`}
      title="Evidenzia nel testo"
      sx={{
        textTransform: "none",
        justifyContent: "flex-start",
        textAlign: "left",
        fontStyle: "italic",
        p: 0.25,
        minWidth: 0,
        overflowWrap: "anywhere",
      }}
    >
      «{text}»
    </Button>
  );
}

function AlertItem({ alert }: { alert: ContinuityAlert }) {
  const entries = useBibleStore((s) => s.entries);
  const bibleStatus = useBibleStore((s) => s.status);
  const entry = alert.bible_entry_id ? entries.find((e) => e.id === alert.bible_entry_id) : null;
  return (
    <Box
      component="li"
      sx={{ py: 0.75, borderBottom: 1, borderColor: "divider", "&:last-child": { border: 0 } }}
    >
      <Stack direction="row" spacing={0.75} sx={{ alignItems: "center", mb: 0.25 }}>
        <Chip
          size="small"
          label={SEVERITY_LABEL[alert.severity]}
          color={alert.severity === "high" ? "error" : "warning"}
          aria-label={`Gravità ${SEVERITY_LABEL[alert.severity].toLowerCase()}`}
        />
        {alert.bible_entry_id &&
          (entry ? (
            <Link
              component="button"
              type="button"
              variant="caption"
              onClick={() => void openBibleEntry(entry.id)}
              title={`Apri la scheda (${BIBLE_CATEGORY_LABEL[entry.category as EntryCategory]})`}
              sx={{ textAlign: "left" }}
            >
              Scheda: {entry.name}
            </Link>
          ) : (
            <Typography variant="caption" color="text.secondary">
              {bibleStatus === "ready" ? "Scheda eliminata" : "Scheda…"}
            </Typography>
          ))}
      </Stack>
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        {alert.conflict_reason}
      </Typography>
      <Quote text={alert.quote_excerpt} />
    </Box>
  );
}

function CritiqueItem({ critique }: { critique: StyleCritique }) {
  return (
    <Box
      component="li"
      sx={{ py: 0.75, borderBottom: 1, borderColor: "divider", "&:last-child": { border: 0 } }}
    >
      <Chip
        size="small"
        variant="outlined"
        label={CATEGORY_LABEL[critique.category]}
        sx={{ mb: 0.25 }}
      />
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        {critique.suggestion}
      </Typography>
      <Quote text={critique.quote_excerpt} />
    </Box>
  );
}

/** «Evidenzia tutto» / «Togli», and what the editor found for the last request. */
function HighlightControls({ quotes }: { quotes: string[] }) {
  const highlight = useReviewerStore((s) => s.highlight);
  const matches = useReviewerStore((s) => s.highlightMatches);
  const request = useReviewerStore((s) => s.requestHighlight);
  const clear = useReviewerStore((s) => s.clearHighlight);
  if (quotes.length === 0) return null;
  return (
    <Stack spacing={0.5}>
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" onClick={() => request(quotes)}>
          Evidenzia tutto nel testo
        </Button>
        {highlight && (
          <Button size="small" onClick={clear}>
            Togli
          </Button>
        )}
      </Stack>
      <Typography
        variant="caption"
        color={matches === 0 ? "warning.main" : "text.secondary"}
        role="status"
        aria-live="polite"
      >
        {highlight === null || matches === null
          ? "Le evidenziazioni spariscono da sole quando modifichi il testo."
          : matches === 0
            ? "Passo non trovato nell'editor: il rapporto riguarda un testo diverso dalla tua bozza (per esempio la proposta, che non è ancora accettata)."
            : matches === 1
              ? "1 passo evidenziato nell'editor."
              : `${matches} passi evidenziati nell'editor.`}
      </Typography>
    </Stack>
  );
}
