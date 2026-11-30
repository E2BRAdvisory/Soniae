import { AlertSeverity, CritiqueCategory, Verdict, type ReviewReport } from "../../lib/backend";

/** Pass mark of the score (1 to 10) shown next to the verdict. */
export const SCORE_MAX = 10;

export const VERDICT_LABEL: Record<Verdict, string> = {
  [Verdict.$zero]: "",
  [Verdict.VerdictPass]: "Superata",
  [Verdict.VerdictNeedsRefine]: "Da migliorare",
};

export const SEVERITY_LABEL: Record<AlertSeverity, string> = {
  [AlertSeverity.$zero]: "",
  [AlertSeverity.SeverityHigh]: "Alta",
  [AlertSeverity.SeverityMedium]: "Media",
};

export const CATEGORY_LABEL: Record<CritiqueCategory, string> = {
  [CritiqueCategory.$zero]: "",
  [CritiqueCategory.CritiqueRepetition]: "Ripetizione",
  [CritiqueCategory.CritiquePassive]: "Forma passiva",
  [CritiqueCategory.CritiquePacing]: "Ritmo",
  [CritiqueCategory.CritiqueShowDontTell]: "Show, don't tell",
  [CritiqueCategory.CritiqueDialogue]: "Dialoghi",
};

export const SUB_SCORE_LABEL = {
  pacing: "Ritmo",
  dialogue: "Dialoghi",
  consistency: "Coerenza",
  show_dont_tell: "Show, don't tell",
} as const;

/** Every quote of a report, without repetitions: what «Evidenzia tutto» asks the editor. */
export function reportQuotes(report: ReviewReport): string[] {
  const all = [
    ...(report.continuity_alerts ?? []).map((a) => a.quote_excerpt),
    ...(report.style_critiques ?? []).map((c) => c.quote_excerpt),
  ];
  return [...new Set(all.map((q) => q.trim()).filter((q) => q !== ""))];
}
