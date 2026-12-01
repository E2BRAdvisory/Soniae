import { Role } from "../../lib/backend";

export const ROLE_LABEL: Record<string, string> = {
  [Role.RoleWriter]: "Writer",
  [Role.RoleReviewer]: "Reviewer",
  [Role.RoleSummarizer]: "Summarizer",
};

/** Roles in the order of the role matrix. */
export const USAGE_ROLES = [Role.RoleWriter, Role.RoleReviewer, Role.RoleSummarizer] as const;

/** Integer in it-IT notation (1.234). */
export function formatInt(n: number): string {
  return Math.round(n).toLocaleString("it-IT");
}

/** Milliseconds in it-IT notation; «—» when the value is unknown (0). */
export function formatMs(n: number): string {
  return n > 0 ? `${formatInt(n)} ms` : "—";
}

/** Local date and time of an ISO instant, in it-IT. */
export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "medium" });
}
