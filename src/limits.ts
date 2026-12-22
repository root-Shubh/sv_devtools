// Every timeout, limit and workflow rule the person can change. Read at the moment of use, so that a
// change applies without reloading the window. Nothing here needs VS Code: activation hands in the reader.

interface NumberSpec {
  default: number;
  min: number;
  max: number;
  description: string;
}

const n = (fallback: number, min: number, max: number, description: string): NumberSpec => ({
  default: fallback,
  min,
  max,
  description
});

/** Keys are setting names without the `devtool.` prefix. */
export const NUMBERS = {
  "ai.quietSeconds": n(
    30,
    0,
    3600,
    "Seconds of silence before Dev Chat says the agent has not answered. 0 turns the notice off."
  ),
  "ai.runTimeoutSeconds": n(0, 0, 86400, "Seconds after which Dev Chat stops a run. 0 means no limit."),
  "ai.checkTimeoutSeconds": n(15, 1, 600, "Seconds to wait when checking that an agent works."),
  "ai.maxAttachmentCharacters": n(
    20000,
    1000,
    500000,
    "Characters kept from each thing attached to a request (the end is kept)."
  ),
  "tools.commandTimeoutSeconds": n(60, 1, 3600, "Seconds an agent's SSH or database command may run."),
  "tools.requestTimeoutSeconds": n(30, 1, 600, "Seconds to wait for GitHub, GitLab or Jira when an agent asks."),
  "flow.requestTimeoutSeconds": n(20, 1, 600, "Seconds Dev Flow waits for GitHub, GitLab or Jira."),
  "flow.gitTimeoutSeconds": n(120, 5, 3600, "Seconds Dev Flow lets a git command run."),
  "http.timeoutSeconds": n(30, 1, 600, "Timeout for a new request in the API Client. Each request can change its own."),
  "http.maxResponseMB": n(5, 1, 100, "Largest response the API Client reads, in megabytes."),
  "terminal.maxOutputCharacters": n(40000, 1000, 1000000, "Characters of output kept for each watched command."),
  "terminal.maxRuns": n(20, 1, 200, "Commands remembered for each terminal."),
  "index.maxFiles": n(6000, 100, 100000, "Most files the code index reads."),
  "index.maxFileKB": n(400, 10, 10000, "Files larger than this, in kilobytes, are left out of the code index.")
} satisfies Record<string, NumberSpec>;

const BRANCH = /^(?!-)(?!.*\.\.)[\w./-]+$/;
const isBranch = (v: unknown): v is string => typeof v === "string" && BRANCH.test(v);

export const RULES = {
  "flow.protectedBranches": {
    default: ["master", "develop", "qa", "staging", "release"],
    valid: (v: unknown) => Array.isArray(v) && v.every(isBranch),
    description: "Branches Dev Flow will not commit to or push. The base branch is always one of them."
  },
  "flow.baseBranch": {
    default: "develop",
    valid: isBranch,
    description: "Branch that new feature branches start from and pull requests go into."
  },
  "flow.promotionChain": {
    default: ["develop", "qa", "staging", "release", "master"],
    valid: (v: unknown) => Array.isArray(v) && v.length !== 1 && v.every(isBranch),
    description: "Branches in promotion order, each promoted into the next. Empty turns promotion off."
  },
  "flow.branchFormat": {
    default: "feature-{key}",
    valid: (v: unknown) => typeof v === "string" && /^[\w./-]*\{key\}$/.test(v) && !v.startsWith("-"),
    description: "Name of a new ticket branch. Must end with {key}."
  },
  "flow.commitFormat": {
    default: "{key} #comment {summary}",
    valid: (v: unknown) => typeof v === "string" && v.includes("{key}") && v.includes("{summary}") && !/[\r\n]/.test(v),
    description: "First line of a commit. Must contain {key} and {summary}."
  }
};

type Read = (key: string) => unknown;
let read: Read = () => undefined;
let warn: (message: string) => void = () => undefined;
const warned = new Set<string>();

export function configureLimits(reader: Read, warning: (message: string) => void): void {
  read = reader;
  warn = warning;
  warned.clear();
}

function invalid(key: string, value: unknown, expected: string, fallback: unknown): void {
  const id = `${key}=${JSON.stringify(value)}`;
  if (warned.has(id)) return;
  warned.add(id);
  warn(`devtool.${key} must be ${expected}. Using the default, ${JSON.stringify(fallback)}.`);
}

export function limit(key: keyof typeof NUMBERS): number {
  const spec = NUMBERS[key];
  const value = read(key);
  if (value === undefined) return spec.default;
  if (typeof value === "number" && Number.isFinite(value) && value >= spec.min && value <= spec.max) {
    return Math.round(value);
  }
  invalid(key, value, `a number from ${spec.min} to ${spec.max}`, spec.default);
  return spec.default;
}

export function rule<K extends keyof typeof RULES>(key: K): (typeof RULES)[K]["default"] {
  const spec = RULES[key];
  const value = read(key);
  if (value === undefined) return spec.default;
  if (spec.valid(value)) return value as (typeof RULES)[K]["default"];
  invalid(key, value, "a value in the documented form", spec.default);
  return spec.default;
}
