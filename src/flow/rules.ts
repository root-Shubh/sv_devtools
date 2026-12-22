// Pure rules of the owner's workflow: branch names, commit messages, protected branches, PR text.
// Nothing here touches VS Code, git or the network, so it is fully unit tested.

import { rule } from "../limits";

export const baseBranch = (): string => rule("flow.baseBranch");
/** Promotion order: each step is promoted into the next one with its own pull request. */
export const promotionChain = (): readonly string[] => rule("flow.promotionChain");
export const protectedBranches = (): readonly string[] => [...rule("flow.protectedBranches"), baseBranch()];
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const branchPrefix = () => rule("flow.branchFormat").replace("{key}", "");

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
  const short = name.trim().replace(/^refs\/heads\//, "");
  // The person's own prefix is read back as well as the usual ones.
  const prefix = branchPrefix();
  const m = BRANCH_RE.exec(prefix && short.startsWith(prefix) ? short.slice(prefix.length) : short);
  if (!m) return null;
  return { key: `${m[1]}-${m[2]}`, project: m[1], number: Number(m[2]) };
}

export function featureBranchName(key: string): string {
  if (!isJiraKey(key)) throw new Error(`"${key}" is not a Jira key such as SVDEV-12.`);
  return rule("flow.branchFormat").replace("{key}", key);
}

export function isProtectedBranch(name: string): boolean {
  const n = name
    .trim()
    .replace(/^refs\/heads\//, "")
    .replace(/^(refs\/remotes\/)?origin\//, "");
  return protectedBranches().includes(n);
}

export function assertCanCommit(branch: string): void {
  if (!branch || branch === "HEAD") throw new Error("HEAD is detached. Switch to a feature branch before committing.");
  if (isProtectedBranch(branch))
    throw new Error(
      `"${branch}" is a protected branch. Create ${branchPrefix()}<KEY>-<n> from ${baseBranch()} and commit there.`
    );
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
  const subject = rule("flow.commitFormat")
    .replace("{key}", () => key)
    .replace("{summary}", () => s);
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
  const pattern = escaped(rule("flow.commitFormat"))
    .replace(escaped("{key}"), "[A-Z][A-Z0-9]{1,9}-\\d+")
    .replace(escaped("{summary}"), "(.*)")
    .replace(/ /g, "\\s+");
  return (new RegExp(`^${pattern}$`).exec(subject)?.[1] ?? subject).trim();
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
  const chain = promotionChain();
  const i = chain.indexOf(branch);
  return i >= 0 && i < chain.length - 1 ? chain[i + 1] : null;
}
