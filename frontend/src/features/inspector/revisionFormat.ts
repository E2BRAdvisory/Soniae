import { AuthorType, type RevisionSummary } from "../../lib/backend";

export const AUTHOR_LABEL: Record<AuthorType, string> = {
  [AuthorType.$zero]: "",
  [AuthorType.AuthorHuman]: "Umano",
  [AuthorType.AuthorWriterAI]: "Writer AI",
  [AuthorType.AuthorRefineAI]: "Refine AI",
};

export function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
}

/** «v2 · Writer AI · 28 nov 2026, 10:00»: how a revision is named in selects and titles. */
export function revisionLabel(r: RevisionSummary): string {
  return `v${r.versionNum} · ${AUTHOR_LABEL[r.authorType]} · ${formatDate(r.createdAt)}`;
}

/** Score as shown in a chip: integers as they are, others with one decimal (Italian comma). */
export function formatScore(score: number): string {
  return Number.isInteger(score) ? String(score) : score.toFixed(1).replace(".", ",");
}

/** Chip color of a score against the project's pass mark: at or over, within 2 under, below. */
export function scoreColor(score: number, threshold: number): "success" | "warning" | "error" {
  if (score >= threshold) return "success";
  if (score >= threshold - 2) return "warning";
  return "error";
}
