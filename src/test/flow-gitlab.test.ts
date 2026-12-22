import { test } from "node:test";
import * as assert from "node:assert/strict";
import { FetchLike } from "../flow/clients";
import { GitLabClient } from "../flow/gitlab";
import { mapMergeRequest, mapPipelineJobs, pipelineState } from "../flow/gitlabMapping";
import { renderFlowBody } from "../flow/html";
import { detectProvider, parseGitLabRemote } from "../flow/provider";
import { gatherState } from "../flow/state";

const COM = "https://gitlab.com";

test("GitLab remotes: HTTPS, SSH, nested groups and a server under a folder", () => {
  const ref = { owner: "group/sub", name: "app" };
  for (const remote of [
    "https://gitlab.com/group/sub/app.git",
    "https://oauth2:tok@gitlab.com/group/sub/app",
    "git@gitlab.com:group/sub/app.git",
    "ssh://git@gitlab.com:2222/group/sub/app.git"
  ])
    assert.deepEqual(parseGitLabRemote(remote, COM), ref, remote);
  const own = "https://git.acme.io:8443/gitlab/";
  assert.deepEqual(parseGitLabRemote("https://git.acme.io:8443/gitlab/group/sub/app.git", own), ref);
});

test("a remote on any other host is never matched", () => {
  for (const remote of [
    "https://evil.example/group/app.git",
    "https://gitlab.com.evil.example/group/app.git",
    "git@evil.example:group/app.git",
    "http://gitlab.com/group/app.git",
    "https://gitlab.com/onlyproject",
    "git@gitlab.com:group/../app"
  ])
    assert.equal(parseGitLabRemote(remote, COM), null, remote);
  assert.equal(parseGitLabRemote("https://gitlab.com/g/a", "http://gitlab.com"), null);
});

test("auto picks the server from origin, and a chosen provider wins", () => {
  assert.equal(detectProvider("auto", "https://github.com/o/r.git", COM).provider, "github");
  assert.equal(detectProvider("auto", "git@gitlab.com:g/a.git", COM).provider, "gitlab");
  assert.deepEqual(detectProvider("github", "git@gitlab.com:g/a.git", COM), { provider: "github", repo: null });
  assert.deepEqual(detectProvider("gitlab", "https://github.com/o/r.git", COM), { provider: "gitlab", repo: null });
});

const git = (remote: string) => async (args: string[]) =>
  args[0] === "rev-parse" ? "feature-SVDEV-80\n" : args[0] === "remote" ? `${remote}\n` : "0\t1\n";

// A GitLab server that knows one project, g/sub/app, and records what it was asked.
function server(routes: Record<string, unknown>) {
  const calls: { url: string; token: string | null; body?: string }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({ url, token: new Headers(init?.headers).get("private-token"), body: init?.body as string });
    const hit = routes[url.replace(`${COM}/api/v4/projects/g%2Fsub%2Fapp`, "")];
    return hit === undefined
      ? new Response("nope", { status: 404 })
      : new Response(JSON.stringify(hit), { status: 200 });
  };
  return { f, calls };
}

const mr = {
  iid: 4,
  title: "SVDEV-80: x",
  web_url: "https://gitlab.com/g/sub/app/-/merge_requests/4",
  state: "opened",
  sha: "abc",
  detailed_merge_status: "mergeable",
  head_pipeline: { id: 9, status: "success" }
};

test("a GitLab origin shows the merge request, pipeline and promotion with no GitHub errors", async () => {
  const { f, calls } = server({
    "/merge_requests?state=all&order_by=created_at&per_page=20&source_branch=feature-SVDEV-80": [
      { iid: 5, state: "opened", source_project_id: 2, target_project_id: 1 }, // from a fork
      { iid: 4, state: "opened", source_project_id: 1, target_project_id: 1 }
    ],
    "/merge_requests/4": mr,
    "/pipelines/9/jobs?per_page=100": [{ name: "test", status: "success" }],
    "/merge_requests/4/approvals": { approved_by: [{}] },
    "/pipelines?per_page=1&ref=feature-SVDEV-80": [{ id: 9, status: "running", web_url: "https://x" }],
    "/repository/compare?from=qa&to=develop": { commits: [{}, {}] }
  });
  const m = await gatherState({
    git: git("git@gitlab.com:g/sub/app.git"),
    gitlab: new GitLabClient({ token: "TOK", baseUrl: COM, fetch: f }),
    jiraConfigured: true,
    label: "t"
  });
  assert.deepEqual(m.errors, []);
  assert.equal(m.provider, "gitlab");
  assert.equal(m.pr?.number, 4);
  assert.equal(m.pr?.review, "approved");
  assert.equal(m.pr?.checksOverall, "success");
  assert.equal(m.lastRun?.conclusion, "pending");
  assert.equal(m.chain?.steps[0].ahead, 2);
  assert.equal(m.chain?.steps[1].ahead, null); // a branch that does not exist
  assert.ok(calls.every((c) => c.url.startsWith(`${COM}/api/v4/`) && c.token === "TOK"));

  const html = renderFlowBody(m);
  assert.match(html, /Merge request<\/h2>/);
  assert.match(html, />!4<\/a>/);
  assert.match(html, /Open MR/);
  assert.match(html, /data-cmd="providerAuto" class="ghost" aria-pressed="true"/);
  // Only the switch itself may still offer the other server.
  assert.doesNotMatch(html.replace(/<div class="providers"[\s\S]*?<\/div>/, ""), /GitHub|[Pp]ull request/);
});

test("a missing token or unmatched origin names the provider and the fix", async () => {
  const none = await gatherState({ git: git("git@gitlab.com:g/a.git"), jiraConfigured: true, label: "t" });
  assert.match(none.notes[0], /GitLab token.*Set Service Token/);
  const other = await gatherState({
    git: git("git@git.acme.io:g/a.git"),
    provider: "gitlab",
    jiraConfigured: true,
    label: "t"
  });
  assert.match(other.notes[0], /Provider is GitLab.*gitlab\.com.*devtool\.gitlab\.url/);
  assert.equal(other.repo, null);
});

test("opening a merge request targets develop and refuses a protected source", async () => {
  const { f, calls } = server({ "/merge_requests": { iid: 7, web_url: "https://x" } });
  const gl = new GitLabClient({ token: "t", baseUrl: COM, fetch: f });
  assert.deepEqual(await gl.createPr("g/sub", "app", { title: "t", body: "b", head: "feature-SVDEV-1" }), {
    number: 7,
    url: "https://x"
  });
  assert.equal(JSON.parse(calls[0].body!).target_branch, "develop");
  await assert.rejects(() => gl.createPr("g/sub", "app", { title: "t", body: "b", head: "master" }), /protected/);
  await assert.rejects(() => gl.findPr("g/..", "app", "x"), /Invalid project path/);
});

test("pipeline states, allowed failures and merge status", () => {
  assert.equal(pipelineState("canceled"), "failure");
  assert.equal(pipelineState("running"), "pending");
  assert.equal(mapPipelineJobs([{ name: "lint", status: "failed", allow_failure: true }])[0].state, "neutral");
  const blocked = mapMergeRequest({ ...mr, detailed_merge_status: "requested_changes" }, [], {});
  assert.equal(blocked.mergeable, "blocked");
  assert.equal(blocked.review, "changes_requested");
  assert.equal(mapMergeRequest({ ...mr, head_pipeline: { status: "failed" } }, [], {}).checksOverall, "failure");
  assert.doesNotThrow(() => mapMergeRequest(null, [], null));
});
