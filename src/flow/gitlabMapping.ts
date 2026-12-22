// Maps raw GitLab JSON into the same shapes as GitHub's. A missing field never throws.
import { overallChecks } from "./mapping";
import type { CheckInfo, CheckState, PrInfo, PrState, ReviewState, RunInfo } from "./types";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export function pipelineState(status: string): CheckState {
  switch (status) {
    case "success":
      return "success";
    case "skipped":
    case "manual":
      return "neutral";
    case "failed":
    case "canceled":
      return "failure";
    default:
      return "pending"; // created, pending, running, preparing, scheduled, waiting_for_resource...
  }
}

export function mapPipelineJobs(raw: unknown): CheckInfo[] {
  return arr(raw).map((j) => {
    const job = obj(j);
    const state = pipelineState(str(job.status));
    // A job that is allowed to fail does not fail the merge request.
    return { name: str(job.name, "job"), state: state === "failure" && job.allow_failure === true ? "neutral" : state };
  });
}

// GitLab's detailed_merge_status, as the words the view already uses. Anything else blocks the merge.
const MERGE_STATE: Record<string, string> = {
  mergeable: "clean",
  need_rebase: "behind",
  conflict: "dirty",
  draft_status: "draft",
  ci_must_pass: "unstable",
  ci_still_running: "unstable",
  checking: "unknown",
  unchecked: "unknown",
  preparing: "unknown",
  not_open: "unknown"
};

export function mapMergeRequest(raw: unknown, checks: CheckInfo[], approvals: unknown): PrInfo {
  const mr = obj(raw);
  const detail = str(mr.detailed_merge_status);
  let state: PrState = "open";
  if (mr.state === "merged") state = "merged";
  else if (mr.state === "closed") state = "closed";
  else if (mr.draft === true) state = "draft";
  let review: ReviewState = arr(obj(approvals).approved_by).length ? "approved" : "none";
  if (detail === "requested_changes") review = "changes_requested";
  // With no jobs to read (another project's pipeline), the pipeline's own status still counts.
  const pipeline = str(obj(mr.head_pipeline).status);
  return {
    number: Number(mr.iid) || 0,
    title: str(mr.title),
    url: str(mr.web_url),
    state,
    sha: str(mr.sha),
    mergeable: detail ? (MERGE_STATE[detail] ?? "blocked") : "unknown",
    review,
    checks,
    checksOverall: checks.length || !pipeline ? overallChecks(checks) : pipelineState(pipeline)
  };
}

export function mapPipeline(raw: unknown): RunInfo | null {
  const run = obj(arr(raw)[0]);
  if (!run.id) return null;
  return {
    name: str(run.name) || `pipeline ${Number(run.id)}`,
    conclusion: pipelineState(str(run.status)),
    url: str(run.web_url)
  };
}

export function mapCompareCommits(raw: unknown): number | null {
  const commits = obj(raw).commits;
  return Array.isArray(commits) ? commits.length : null;
}
