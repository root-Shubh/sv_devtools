// Gathers everything the Dev Flow view shows. Git and the clients are injected so this is testable.
import { computePromotion } from "./promotion";
import { parseGitHubRemote } from "./mapping";
import { BASE_BRANCH, isProtectedBranch, PROMOTION_CHAIN, parseBranch } from "./rules";
import type { GitHubClient, JiraClient } from "./clients";
import type { FlowViewModel } from "./types";

export type GitRun = (args: string[]) => Promise<string>;

export interface GatherDeps {
  git: GitRun;
  github?: GitHubClient;
  jira?: JiraClient;
  /** Whether Jira url, email and token are configured: decides which note to show. */
  jiraConfigured: boolean;
  label: string;
  /** Skip the promotion chain (many requests): used by the status bar poll. */
  light?: boolean;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function gatherState(d: GatherDeps): Promise<FlowViewModel> {
  const m: FlowViewModel = {
    repo: null,
    branch: "",
    protectedBranch: false,
    key: null,
    ticket: null,
    pr: null,
    aheadBehind: null,
    lastRun: null,
    chain: null,
    notes: [],
    errors: [],
    updatedLabel: d.label
  };
  try {
    m.branch = (await d.git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    m.repo = parseGitHubRemote((await d.git(["remote", "get-url", "origin"])).trim());
  } catch (e) {
    m.errors.push(`Git: ${msg(e)}`);
    return m;
  }
  m.protectedBranch = isProtectedBranch(m.branch);
  m.key = parseBranch(m.branch)?.key ?? null;
  try {
    const [behind, ahead] = (await d.git(["rev-list", "--left-right", "--count", `origin/${BASE_BRANCH}...HEAD`]))
      .trim()
      .split(/\s+/)
      .map(Number);
    if (Number.isFinite(ahead) && Number.isFinite(behind)) m.aheadBehind = { ahead, behind };
  } catch {
    /* no origin/develop locally: shown as unavailable */
  }

  const jobs: Promise<void>[] = [];
  if (m.key && d.jira) {
    jobs.push(
      d.jira
        .getIssue(m.key)
        .then((t) => void (m.ticket = t))
        .catch((e) => void m.errors.push(`Jira: ${msg(e)}`))
    );
  } else if (m.key && !d.jiraConfigured)
    m.notes.push("Set devtool.jira.url, devtool.jira.email and a Jira token to see the ticket.");

  const repo = m.repo;
  if (!repo) m.notes.push("origin is not a GitHub repository, so pull requests and promotion are unavailable.");
  else if (!d.github)
    m.notes.push('Save a GitHub token with "Dev Tool: Set Service Token" to see pull requests and CI.');
  else {
    const gh = d.github;
    if (!m.protectedBranch && m.branch && m.branch !== "HEAD") {
      jobs.push(
        gh
          .findPr(repo.owner, repo.name, m.branch)
          .then((pr) => void (m.pr = pr))
          .catch((e) => void m.errors.push(`GitHub PR: ${msg(e)}`))
      );
    }
    if (m.branch && m.branch !== "HEAD") {
      jobs.push(
        gh
          .latestRun(repo.owner, repo.name, m.branch)
          .then((r) => void (m.lastRun = r))
          .catch((e) => void m.errors.push(`GitHub CI: ${msg(e)}`))
      );
    }
    if (d.light) {
      await Promise.all(jobs);
      return m;
    }
    const counts: Record<string, number | null> = {};
    for (let i = 0; i < PROMOTION_CHAIN.length - 1; i++) {
      const from = PROMOTION_CHAIN[i];
      const to = PROMOTION_CHAIN[i + 1];
      jobs.push(
        gh
          .compareAhead(repo.owner, repo.name, to, from)
          .then((n) => void (counts[`${from}>${to}`] = n))
          .catch((e) => {
            counts[`${from}>${to}`] = null;
            if (!m.errors.some((x) => x.startsWith("GitHub promotion"))) m.errors.push(`GitHub promotion: ${msg(e)}`);
          })
      );
    }
    await Promise.all(jobs);
    m.chain = computePromotion(counts);
    return m;
  }
  await Promise.all(jobs);
  return m;
}
