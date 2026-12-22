// Small GitLab client with the same calls as the GitHub one, so Dev Flow treats both alike.
// The token is only ever placed in a request header.
import { ApiError, FetchLike, request } from "./clients";
import { mapCompareCommits, mapMergeRequest, mapPipeline, mapPipelineJobs } from "./gitlabMapping";
import { BASE_BRANCH, isProtectedBranch } from "./rules";
import type { PrInfo, RunInfo } from "./types";

export interface GitLabOptions {
  token: string;
  baseUrl: string;
  fetch?: FetchLike;
}

const enc = encodeURIComponent;

export class GitLabClient {
  private readonly f: FetchLike;
  private readonly base: string;
  private readonly headers: Record<string, string>;

  constructor(o: GitLabOptions) {
    this.f = o.fetch ?? fetch;
    this.base = `${o.baseUrl.replace(/\/+$/, "")}/api/v4`;
    this.headers = { "private-token": o.token, accept: "application/json", "content-type": "application/json" };
  }

  private call(method: string, path: string, body?: unknown): Promise<unknown> {
    return request(this.f, `${this.base}${path}`, {
      method,
      headers: this.headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  private project(owner: string, name: string): string {
    const parts = [...owner.split("/"), name];
    if (parts.some((p) => !/^[\w.-]+$/.test(p) || /^\.+$/.test(p))) throw new Error("Invalid project path.");
    return `/projects/${enc(parts.join("/"))}`;
  }

  /** The newest merge request from `branch` (open ones first), with its pipeline jobs and approvals. */
  async findPr(owner: string, name: string, branch: string): Promise<PrInfo | null> {
    const p = this.project(owner, name);
    const list = (await this.call(
      "GET",
      `${p}/merge_requests?state=all&order_by=created_at&per_page=20&source_branch=${enc(branch)}`
    )) as { iid?: number; state?: string; source_project_id?: number; target_project_id?: number }[];
    // A fork can have a branch of the same name; only this project's own branch counts.
    const own = (Array.isArray(list) ? list : []).filter((m) => m.source_project_id === m.target_project_id);
    const hit = own.find((m) => m.state === "opened") ?? own[0];
    if (!hit?.iid) return null;
    const raw = (await this.call("GET", `${p}/merge_requests/${Number(hit.iid)}`)) as {
      head_pipeline?: { id?: number };
    };
    const pipeline = Number(raw.head_pipeline?.id) || 0;
    const [jobs, approvals] = await Promise.all([
      pipeline ? this.call("GET", `${p}/pipelines/${pipeline}/jobs?per_page=100`) : Promise.resolve([]),
      // Some GitLab plans and roles cannot read approvals; the rest of the merge request still shows.
      this.call("GET", `${p}/merge_requests/${Number(hit.iid)}/approvals`).catch((e) => {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return {};
        throw e;
      })
    ]);
    return mapMergeRequest(raw, mapPipelineJobs(jobs), approvals);
  }

  async latestRun(owner: string, name: string, branch: string): Promise<RunInfo | null> {
    return mapPipeline(await this.call("GET", `${this.project(owner, name)}/pipelines?per_page=1&ref=${enc(branch)}`));
  }

  /** Commits on `head` that `base` does not have. Null when either branch is missing. */
  async compareAhead(owner: string, name: string, base: string, head: string): Promise<number | null> {
    try {
      return mapCompareCommits(
        await this.call("GET", `${this.project(owner, name)}/repository/compare?from=${enc(base)}&to=${enc(head)}`)
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  /** Opens a merge request into develop. A protected branch can never be the source. */
  async createPr(
    owner: string,
    name: string,
    p: { title: string; body: string; head: string }
  ): Promise<{ number: number; url: string }> {
    if (isProtectedBranch(p.head))
      throw new Error(`Refusing to open a merge request from protected branch "${p.head}".`);
    const raw = (await this.call("POST", `${this.project(owner, name)}/merge_requests`, {
      title: p.title,
      description: p.body,
      source_branch: p.head,
      target_branch: BASE_BRANCH
    })) as { iid?: number; web_url?: string };
    if (!raw.iid || !raw.web_url) throw new Error("GitLab did not return a merge request.");
    return { number: raw.iid, url: raw.web_url };
  }
}
