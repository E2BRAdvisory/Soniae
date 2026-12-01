import { Box, Chip, LinearProgress, Stack, Typography } from "@mui/material";
import { Verdict, type CritiqueTestResult } from "../../lib/backend";
import {
  CATEGORY_LABEL,
  SCORE_MAX,
  SEVERITY_LABEL,
  SUB_SCORE_LABEL,
  VERDICT_LABEL,
} from "../reviewer/reviewFormat";
import { formatInt, formatMs } from "./usageFormat";

function Quote({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <Typography variant="caption" sx={{ fontStyle: "italic", overflowWrap: "anywhere" }}>
      «{text}»
    </Typography>
  );
}

function ListSection({
  id,
  title,
  count,
  emptyText,
  children,
}: {
  id: string;
  title: string;
  count: number;
  emptyText: string;
  children: React.ReactNode;
}) {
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

const itemSx = {
  py: 0.75,
  borderBottom: 1,
  borderColor: "divider",
  "&:last-child": { border: 0 },
} as const;

/** Read-only outcome of «Prova il prompt di critica»: the report, latency and tokens. */
export function CritiqueResult({ result }: { result: CritiqueTestResult }) {
  const { report, usage } = result;
  const alerts = report.continuity_alerts ?? [];
  const critiques = report.style_critiques ?? [];
  const instructions = report.rewrite_instructions ?? [];
  const pass = report.verdict === Verdict.VerdictPass;
  return (
    <Stack spacing={1.5} aria-label="Esito della critica" role="region">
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
        <Typography variant="caption" color="text.secondary">
          Verdetto rispetto alla soglia predefinita del progetto.
        </Typography>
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

      <ListSection
        id="critique-alerts"
        title="Avvisi di continuità"
        count={alerts.length}
        emptyText="Nessun avviso di continuità."
      >
        {alerts.map((a, i) => (
          <Box component="li" key={`${i}:${a.quote_excerpt}`} sx={itemSx}>
            <Chip
              size="small"
              label={SEVERITY_LABEL[a.severity]}
              color={a.severity === "high" ? "error" : "warning"}
              aria-label={`Gravità ${SEVERITY_LABEL[a.severity].toLowerCase()}`}
              sx={{ mb: 0.25 }}
            />
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {a.conflict_reason}
            </Typography>
            <Quote text={a.quote_excerpt} />
          </Box>
        ))}
      </ListSection>

      <ListSection
        id="critique-style"
        title="Critiche di stile"
        count={critiques.length}
        emptyText="Nessuna critica di stile."
      >
        {critiques.map((c, i) => (
          <Box component="li" key={`${i}:${c.quote_excerpt}`} sx={itemSx}>
            <Chip
              size="small"
              variant="outlined"
              label={CATEGORY_LABEL[c.category]}
              sx={{ mb: 0.25 }}
            />
            <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
              {c.suggestion}
            </Typography>
            <Quote text={c.quote_excerpt} />
          </Box>
        ))}
      </ListSection>

      {instructions.length > 0 && (
        <Box component="section" aria-labelledby="critique-instructions">
          <Typography
            id="critique-instructions"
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

      <Typography variant="body2" color="text.secondary" role="status">
        Latenza {formatMs(result.latencyMs)} · {formatInt(usage.tokensIn)} token in ·{" "}
        {formatInt(usage.tokensOut)} token out
        {usage.tokensCached > 0 ? ` · ${formatInt(usage.tokensCached)} da cache` : ""}. Nessun
        consumo viene registrato per questa prova.
      </Typography>

      <Box component="details">
        <Box component="summary" sx={{ cursor: "pointer", typography: "body2" }}>
          JSON grezzo del rapporto
        </Box>
        <Box
          component="pre"
          sx={{
            m: 0,
            mt: 1,
            p: 1,
            maxHeight: 280,
            overflow: "auto",
            bgcolor: "action.hover",
            borderRadius: 1,
            typography: "caption",
            fontFamily: "monospace",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {result.rawJson}
        </Box>
      </Box>
    </Stack>
  );
}
