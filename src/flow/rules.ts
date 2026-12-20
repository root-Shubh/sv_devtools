// Pure rules of the owner's workflow: branch names, commit messages, protected branches, PR text.
// Nothing here touches VS Code, git or the network, so it is fully unit tested.

export const PROTECTED_BRANCHES: readonly string[] = ["master", "develop", "qa", "staging", "release"];
/** Promotion order: each step is promoted into the next one with its own pull request. */
export const PROMOTION_CHAIN: readonly string[] = ["develop", "qa", "staging", "release", "master"];
export const BASE_BRANCH = "develop";

export const COAUTHOR_TRAILER = "Co-Authored-By";

export interface ParsedBranch {
  key: string;
  project: string;
  number: number;
}

const KEY_RE = /^[A-Z][A-Z0-9]{1,9}-\d+$/;
const BRANCH_RE = /^(?:(?:feature|bugfix|hotfix|fix|chore)[-/])?([A-Z][A-Z0-9]{1,9})-(\d+)(?=$|[-/_])/;

export function isJiraKey(value: string): boolean {
  return KEY_RE.test(value);
}

/** Reads the Jira key out of a branch name such as `feature-SVDEV-63` or `bugfix/STEPW-7-crash`. */
export function parseBranch(name: string): ParsedBranch | null {
  const m = BRANCH_RE.exec(name.trim().replace(/^refs\/heads\//, ""));
  if (!m) return null;
  return { key: `${m[1]}-${m[2]}`, project: m[1], number: Number(m[2]) };
}

export function featureBranchName(key: string): string {
  if (!isJiraKey(key)) throw new Error(`"${key}" is not a Jira key such as SVDEV-12.`);
  return `feature-${key}`;
}

export function isProtectedBranch(name: string): boolean {
  const n = name
    .trim()
    .replace(/^refs\/heads\//, "")
    .replace(/^(refs\/remotes\/)?origin\//, "");
  return PROTECTED_BRANCHES.includes(n);
}

export function assertCanCommit(branch: string): void {
  if (!branch || branch === "HEAD") throw new Error("HEAD is detached. Switch to a feature branch before committing.");
  if (isProtectedBranch(branch))
    throw new Error(`"${branch}" is a protected branch. Create feature-<KEY>-<n> from develop and commit there.`);
}

/** The only way this extension builds a `git push` command. Protected branches are refused here, in code. */
export function buildPushArgs(branch: string): string[] {
  const name = branch.trim();
  if (!name || name === "HEAD") throw new Error("Cannot push a detached HEAD.");
  if (isProtectedBranch(name))
    throw new Error(`Refusing to push protected branch "${name}". Open a pull request instead.`);
  if (/^-|[\s:~^?*[\\]|\.\.|^refs\/|\/$|\.lock$/.test(name))
    throw new Error(`"${name}" is not a safe branch name to push.`);
  return ["push", "-u", "origin", name];
}

export interface CommitInput {
  key: string;
  summary: string;
  coAuthor?: string;
}

export const MAX_SUMMARY = 100;

export function buildCommitMessage({ key, summary, coAuthor }: CommitInput): string {
  if (!isJiraKey(key)) throw new Error(`"${key}" is not a Jira key such as SVDEV-12.`);
  const s = summary.replace(/\s+/g, " ").trim();
  if (!s) throw new Error("The commit summary is empty.");
  if (s.length > MAX_SUMMARY) throw new Error(`Keep the summary under ${MAX_SUMMARY + 1} characters.`);
  const subject = `${key} #comment ${s}`;
  const author = (coAuthor ?? "").trim();
  if (!author) return subject;
  if (/[\r\n]/.test(author)) throw new Error("The co-author setting must be a single line.");
  return `${subject}\n\n${COAUTHOR_TRAILER}: ${author}`;
}

export function buildPrTitle(key: string, summary: string): string {
  if (!isJiraKey(key)) throw new Error(`"${key}" is not a Jira key such as SVDEV-12.`);
  const s = summary.replace(/\s+/g, " ").trim();
  if (!s) throw new Error("The pull request summary is empty.");
  return `${key}: ${s}`;
}

export interface PrBodyInput {
  key: string;
  commits: string[];
  tested?: string;
  jiraUrl?: string;
  footer?: string;
}

/** Strips the `<KEY> #comment ` convention from a commit subject so the PR list reads naturally. */
export function commitSubjectText(subject: string): string {
  return subject.replace(/^[A-Z][A-Z0-9]{1,9}-\d+\s+#comment\s+/, "").trim();
}

export function buildPrBody({ key, commits, tested, jiraUrl, footer }: PrBodyInput): string {
  const list = commits.map(commitSubjectText).filter(Boolean);
  const lines = ["## What changed", ...(list.length ? list.map((c) => `- ${c}`) : ["- _Describe the change._"])];
  lines.push("", "## How tested", tested?.trim() || "_Describe how this was tested._");
  lines.push("", "## Jira", jiraUrl ? `[${key}](${jiraUrl.replace(/\/+$/, "")}/browse/${key})` : key);
  if (footer?.trim()) lines.push("", footer.trim());
  return lines.join("\n");
}

/** Promotion helper: which branch receives `branch` next in develop > qa > staging > release > master. */
export function nextInChain(branch: string): string | null {
  const i = PROMOTION_CHAIN.indexOf(branch);
  return i >= 0 && i < PROMOTION_CHAIN.length - 1 ? PROMOTION_CHAIN[i + 1] : null;
}
