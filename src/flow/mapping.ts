// Maps raw Jira and GitHub JSON into the small shapes the view uses. Defensive: a missing field never throws.
import type { CheckInfo, CheckState, PrInfo, PrState, ReviewState, RunInfo, TicketInfo, Transition } from "./types";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function mapJiraIssue(raw: unknown, baseUrl: string): TicketInfo {
  const issue = obj(raw);
  const fields = obj(issue.fields);
  const status = obj(fields.status);
  const cat = str(obj(status.statusCategory).key);
  const key = str(issue.key);
  return {
    key,
    summary: str(fields.summary),
    status: str(status.name, "Unknown"),
    statusCategory: cat === "new" || cat === "indeterminate" || cat === "done" ? cat : "unknown",
    assignee: fields.assignee ? str(obj(fields.assignee).displayName) || null : null,
    url: `${baseUrl.replace(/\/+$/, "")}/browse/${key}`
  };
}

export function mapTransitions(raw: unknown): Transition[] {
  return arr(obj(raw).transitions)
    .map((t) => obj(t))
    .filter((t) => t.id !== undefined)
    .map((t) => ({ id: String(t.id), name: str(t.name), to: str(obj(t.to).name) }));
}

export function checkStateOf(status: string, conclusion: string | null | undefined): CheckState {
  if (status !== "completed") return "pending";
  switch (conclusion) {
    case "success":
      return "success";
    case "neutral":
    case "skipped":
      return "neutral";
    default:
      return "failure"; // failure, cancelled, timed_out, action_required, stale, null
  }
}

export function mapCheckRuns(raw: unknown): CheckInfo[] {
  return arr(obj(raw).check_runs).map((c) => {
    const r = obj(c);
    return { name: str(r.name, "check"), state: checkStateOf(str(r.status), r.conclusion as string | null) };
  });
}

export function overallChecks(checks: CheckInfo[]): CheckState | "none" {
  if (checks.length === 0) return "none";
  if (checks.some((c) => c.state === "failure")) return "failure";
  if (checks.some((c) => c.state === "pending")) return "pending";
  return checks.every((c) => c.state === "neutral") ? "neutral" : "success";
}

/** Latest review per reviewer wins; any outstanding change request beats approvals. */
export function mapReviews(raw: unknown): ReviewState {
  const latest = new Map<string, string>();
  for (const r of arr(raw).map(obj)) {
    const state = str(r.state);
    if (state !== "APPROVED" && state !== "CHANGES_REQUESTED" && state !== "DISMISSED") continue;
    latest.set(str(obj(r.user).login, `#${latest.size}`), state);
  }
  const states = [...latest.values()];
  if (states.includes("CHANGES_REQUESTED")) return "changes_requested";
  return states.includes("APPROVED") ? "approved" : "none";
}

export function mapPr(raw: unknown, checks: CheckInfo[], review: ReviewState): PrInfo {
  const pr = obj(raw);
  const merged = pr.merged === true || Boolean(pr.merged_at);
  let state: PrState = "open";
  if (merged) state = "merged";
  else if (pr.state === "closed") state = "closed";
  else if (pr.draft === true) state = "draft";
  return {
    number: Number(pr.number) || 0,
    title: str(pr.title),
    url: str(pr.html_url),
    state,
    sha: str(obj(pr.head).sha),
    mergeable: str(pr.mergeable_state, "unknown").toLowerCase(),
    review,
    checks,
    checksOverall: overallChecks(checks)
  };
}

export function mapLatestRun(raw: unknown): RunInfo | null {
  const run = obj(arr(obj(raw).workflow_runs)[0]);
  if (!run.id) return null;
  return {
    name: str(run.name, "workflow"),
    conclusion: checkStateOf(str(run.status), run.conclusion as string | null),
    url: str(run.html_url)
  };
}

export function mapCompareAhead(raw: unknown): number | null {
  const n = obj(raw).ahead_by;
  return typeof n === "number" ? n : null;
}

/** Turns an `https://github.com/o/r(.git)` or `git@github.com:o/r.git` remote into owner and name. */
export function parseGitHubRemote(url: string): { owner: string; name: string } | null {
  const m =
    /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(
      url.trim()
    );
  return m ? { owner: m[1], name: m[2] } : null;
}
