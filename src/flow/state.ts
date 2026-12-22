// Gathers everything the Dev Flow view shows. Git and the clients are injected so this is testable.
import { computePromotion } from "./promotion";
import { DEFAULT_GITLAB_URL, detectProvider, ProviderSetting, unmatchedRemote, WORDS } from "./provider";
import { baseBranch, isProtectedBranch, promotionChain, parseBranch } from "./rules";
import type { GitHubClient, JiraClient } from "./clients";
import type { GitLabClient } from "./gitlab";
import type { FlowViewModel } from "./types";

export type GitRun = (args: string[]) => Promise<string>;

export interface GatherDeps {
  git: GitRun;
  github?: GitHubClient;
  gitlab?: GitLabClient;
  /** The devtool.flow.provider setting. */
  provider?: ProviderSetting;
  gitlabUrl?: string;
  jira?: JiraClient;
  /** Whether Jira url, email and token are configured: decides which note to show. */
  jiraConfigured: boolean;
  label: string;
  /** Skip the promotion chain (many requests): used by the status bar poll. */
  light?: boolean;
}

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function gatherState(d: GatherDeps): Promise<FlowViewModel> {
  const setting = d.provider ?? "auto";
  const gitlabUrl = d.gitlabUrl || DEFAULT_GITLAB_URL;
  const m: FlowViewModel = {
    provider: setting === "gitlab" ? "gitlab" : "github",
    providerSetting: setting,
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
    const found = detectProvider(setting, (await d.git(["remote", "get-url", "origin"])).trim(), gitlabUrl);
    m.provider = found.provider;
    m.repo = found.repo;
  } catch (e) {
    m.errors.push(`Git: ${msg(e)}`);
    return m;
  }
  m.protectedBranch = isProtectedBranch(m.branch);
  m.key = parseBranch(m.branch)?.key ?? null;
  try {
    const [behind, ahead] = (await d.git(["rev-list", "--left-right", "--count", `origin/${baseBranch()}...HEAD`]))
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
  const words = WORDS[m.provider];
  const client = m.provider === "gitlab" ? d.gitlab : d.github;
  if (!repo) m.notes.push(unmatchedRemote(setting, gitlabUrl));
  else if (!client)
    m.notes.push(
      `Save a ${words.name} token with "Dev Tool: Set Service Token" to see ${words.request}s and ${words.ci}.`
    );
  else {
    if (!m.protectedBranch && m.branch && m.branch !== "HEAD") {
      jobs.push(
        client
          .findPr(repo.owner, repo.name, m.branch)
          .then((pr) => void (m.pr = pr))
          .catch((e) => void m.errors.push(`${words.name} ${words.short}: ${msg(e)}`))
      );
    }
    if (m.branch && m.branch !== "HEAD") {
      jobs.push(
        client
          .latestRun(repo.owner, repo.name, m.branch)
          .then((r) => void (m.lastRun = r))
          .catch((e) => void m.errors.push(`${words.name} ${words.ci}: ${msg(e)}`))
      );
    }
    if (d.light) {
      await Promise.all(jobs);
      return m;
    }
    const counts: Record<string, number | null> = {};
    const chain = promotionChain();
    for (let i = 0; i < chain.length - 1; i++) {
      const from = chain[i];
      const to = chain[i + 1];
      jobs.push(
        client
          .compareAhead(repo.owner, repo.name, to, from)
          .then((n) => void (counts[`${from}>${to}`] = n))
          .catch((e) => {
            counts[`${from}>${to}`] = null;
            if (!m.errors.some((x) => x.startsWith(`${words.name} promotion`)))
              m.errors.push(`${words.name} promotion: ${msg(e)}`);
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
