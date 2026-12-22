// Small Jira and GitHub clients. Fetch is injected so tests never touch the network.
// Tokens come from the extension's existing secret storage (devtool.token.jira / devtool.token.github)
// and are only ever placed in a request header: never logged, never put in an error message.
import { redact } from "../ai/redact";
import {
  mapCheckRuns,
  mapCompareAhead,
  mapJiraIssue,
  mapLatestRun,
  mapPr,
  mapReviews,
  mapTransitions
} from "./mapping";
import { baseBranch, isJiraKey, isProtectedBranch } from "./rules";
import { limit } from "../limits";
import type { PrInfo, RunInfo, TicketInfo, Transition } from "./types";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

export async function request(f: FetchLike, url: string, init: RequestInit): Promise<unknown> {
  const seconds = limit("flow.requestTimeoutSeconds");
  let res, text;
  try {
    res = await f(url, { ...init, redirect: "error", signal: AbortSignal.timeout(seconds * 1000) });
    text = await res.text();
  } catch (e) {
    if ((e as Error).name !== "TimeoutError") throw e;
    throw new ApiError(`No answer after ${seconds} seconds (devtool.flow.requestTimeoutSeconds).`, 0);
  }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403)
      throw new ApiError(`Access denied (${res.status}). Check the saved token.`, res.status);
    throw new ApiError(`Request failed (${res.status}): ${redact(text).slice(0, 200)}`, res.status);
  }
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError("The server did not return JSON.", res.status);
  }
}

const enc = encodeURIComponent;
const adf = (text: string, link?: string) => ({
  type: "doc",
  version: 1,
  content: [
    {
      type: "paragraph",
      content: link
        ? [
            { type: "text", text: `${text} ` },
            { type: "text", text: link, marks: [{ type: "link", attrs: { href: link } }] }
          ]
        : [{ type: "text", text }]
    }
  ]
});

export interface JiraOptions {
  baseUrl: string;
  email: string;
  token: string;
  fetch?: FetchLike;
}

export class JiraClient {
  private readonly f: FetchLike;
  private readonly base: string;
  private readonly headers: Record<string, string>;

  constructor(o: JiraOptions) {
    this.f = o.fetch ?? fetch;
    this.base = o.baseUrl.replace(/\/+$/, "");
    this.headers = {
      authorization: `Basic ${Buffer.from(`${o.email}:${o.token}`).toString("base64")}`,
      accept: "application/json",
      "content-type": "application/json"
    };
  }

  private call(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(this.f, `${this.base}/rest/api/3${path}`, {
      method,
      headers: this.headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  private key(key: string): string {
    if (!isJiraKey(key)) throw new Error(`"${key}" is not a Jira key.`);
    return key;
  }

  async getIssue(key: string): Promise<TicketInfo> {
    const raw = await this.call("GET", `/issue/${this.key(key)}?fields=summary,status,assignee`);
    return mapJiraIssue(raw, this.base);
  }

  async getTransitions(key: string): Promise<Transition[]> {
    return mapTransitions(await this.call("GET", `/issue/${this.key(key)}/transitions`));
  }

  async transition(key: string, id: string): Promise<void> {
    if (!/^\d+$/.test(id)) throw new Error("Invalid transition id.");
    await this.call("POST", `/issue/${this.key(key)}/transitions`, { transition: { id } });
  }

  async comment(key: string, text: string, link?: string): Promise<void> {
    await this.call("POST", `/issue/${this.key(key)}/comment`, { body: adf(text, link) });
  }

  async createIssue(project: string, type: string, summary: string): Promise<string> {
    const raw = (await this.call("POST", "/issue", {
      fields: { project: { key: project }, summary, issuetype: { name: type } }
    })) as { key?: string };
    if (!raw.key || !isJiraKey(raw.key)) throw new Error("Jira did not return an issue key.");
    return raw.key;
  }
}

export interface GitHubOptions {
  token: string;
  baseUrl?: string;
  fetch?: FetchLike;
}

export class GitHubClient {
  private readonly f: FetchLike;
  private readonly base: string;
  private readonly headers: Record<string, string>;

  constructor(o: GitHubOptions) {
    this.f = o.fetch ?? fetch;
    this.base = (o.baseUrl ?? "https://api.github.com").replace(/\/+$/, "");
    this.headers = {
      authorization: `Bearer ${o.token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "sv-devtools"
    };
  }

  private call(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(this.f, `${this.base}${path}`, {
      method,
      headers: this.headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  private repo(owner: string, name: string): string {
    if (!/^[\w.-]+$/.test(owner) || !/^[\w.-]+$/.test(name)) throw new Error("Invalid repository.");
    return `/repos/${owner}/${name}`;
  }

  /** The newest pull request whose head is `branch` (open ones first), with checks and review state. */
  async findPr(owner: string, name: string, branch: string): Promise<PrInfo | null> {
    const r = this.repo(owner, name);
    const list = (await this.call("GET", `${r}/pulls?state=all&per_page=5&head=${enc(`${owner}:${branch}`)}`)) as {
      number?: number;
      state?: string;
    }[];
    const hit =
      (Array.isArray(list) ? list : []).find((p) => p.state === "open") ?? (Array.isArray(list) ? list[0] : undefined);
    if (!hit?.number) return null;
    const raw = (await this.call("GET", `${r}/pulls/${hit.number}`)) as { head?: { sha?: string } };
    const sha = raw.head?.sha ?? "";
    const [checks, reviews] = await Promise.all([
      sha && /^[0-9a-f]{7,40}$/i.test(sha)
        ? this.call("GET", `${r}/commits/${sha}/check-runs?per_page=50`)
        : Promise.resolve({}),
      this.call("GET", `${r}/pulls/${hit.number}/reviews?per_page=50`)
    ]);
    return mapPr(raw, mapCheckRuns(checks), mapReviews(reviews));
  }

  async latestRun(owner: string, name: string, branch: string): Promise<RunInfo | null> {
    const raw = await this.call("GET", `${this.repo(owner, name)}/actions/runs?per_page=1&branch=${enc(branch)}`);
    return mapLatestRun(raw);
  }

  /** Commits on `head` that `base` does not have. Null when either branch is missing. */
  async compareAhead(owner: string, name: string, base: string, head: string): Promise<number | null> {
    try {
      return mapCompareAhead(await this.call("GET", `${this.repo(owner, name)}/compare/${enc(base)}...${enc(head)}`));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /** Opens a pull request into develop. A protected branch can never be the head. */
  async createPr(
    owner: string,
    name: string,
    p: { title: string; body: string; head: string }
  ): Promise<{ number: number; url: string }> {
    if (isProtectedBranch(p.head))
      throw new Error(`Refusing to open a pull request from protected branch "${p.head}".`);
    const raw = (await this.call("POST", `${this.repo(owner, name)}/pulls`, {
      title: p.title,
      body: p.body,
      head: p.head,
      base: baseBranch()
    })) as { number?: number; html_url?: string };
    if (!raw.number || !raw.html_url) throw new Error("GitHub did not return a pull request.");
    return { number: raw.number, url: raw.html_url };
  }
}
