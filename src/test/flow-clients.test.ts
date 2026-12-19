import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as http from "node:http";
import { AddressInfo } from "node:net";
import { ApiError, FetchLike, GitHubClient, JiraClient } from "../flow/clients";
import {
  checkStateOf,
  mapCheckRuns,
  mapJiraIssue,
  mapLatestRun,
  mapPr,
  mapReviews,
  mapTransitions,
  overallChecks,
  parseGitHubRemote
} from "../flow/mapping";

const issueFixture = {
  key: "SVDEV-63",
  fields: {
    summary: "Dev Flow",
    status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
    assignee: { displayName: "Shubh" }
  }
};

test("maps a Jira issue, tolerating missing fields", () => {
  const t = mapJiraIssue(issueFixture, "https://x.atlassian.net/");
  assert.deepEqual(t, {
    key: "SVDEV-63",
    summary: "Dev Flow",
    status: "In Progress",
    statusCategory: "indeterminate",
    assignee: "Shubh",
    url: "https://x.atlassian.net/browse/SVDEV-63"
  });
  const bare = mapJiraIssue({ key: "A-1", fields: { assignee: null } }, "https://x");
  assert.equal(bare.assignee, null);
  assert.equal(bare.statusCategory, "unknown");
  assert.doesNotThrow(() => mapJiraIssue(null, "https://x"));
});

test("maps Jira transitions (ids are read, never hardcoded)", () => {
  assert.deepEqual(
    mapTransitions({
      transitions: [
        { id: "31", name: "In Review", to: { name: "In Review" } },
        { id: "41", name: "Done", to: { name: "Done" } }
      ]
    }),
    [
      { id: "31", name: "In Review", to: "In Review" },
      { id: "41", name: "Done", to: "Done" }
    ]
  );
  assert.deepEqual(mapTransitions({}), []);
});

test("check states and overall summary", () => {
  assert.equal(checkStateOf("queued", null), "pending");
  assert.equal(checkStateOf("completed", "success"), "success");
  assert.equal(checkStateOf("completed", "skipped"), "neutral");
  for (const c of ["failure", "cancelled", "timed_out", null]) assert.equal(checkStateOf("completed", c), "failure");
  const checks = mapCheckRuns({
    check_runs: [
      { name: "build (ubuntu)", status: "completed", conclusion: "success" },
      { name: "build (windows)", status: "in_progress", conclusion: null },
      { name: "build (macos)", status: "completed", conclusion: "success" }
    ]
  });
  assert.equal(checks.length, 3);
  assert.equal(overallChecks(checks), "pending");
  assert.equal(
    overallChecks([
      { name: "a", state: "failure" },
      { name: "b", state: "pending" }
    ]),
    "failure"
  );
  assert.equal(
    overallChecks([
      { name: "a", state: "success" },
      { name: "b", state: "neutral" }
    ]),
    "success"
  );
  assert.equal(overallChecks([]), "none");
});

test("review state: latest per reviewer, change requests win", () => {
  const u = (login: string, state: string) => ({ user: { login }, state });
  assert.equal(mapReviews([u("a", "APPROVED")]), "approved");
  assert.equal(mapReviews([u("a", "CHANGES_REQUESTED"), u("a", "APPROVED")]), "approved");
  assert.equal(mapReviews([u("a", "APPROVED"), u("b", "CHANGES_REQUESTED")]), "changes_requested");
  assert.equal(mapReviews([u("a", "COMMENTED")]), "none");
  assert.equal(mapReviews(null), "none");
});

test("maps a pull request", () => {
  const raw = {
    number: 7,
    title: "SVDEV-63: x",
    html_url: "https://github.com/o/r/pull/7",
    state: "open",
    draft: false,
    mergeable_state: "CLEAN",
    head: { sha: "abc1234" }
  };
  const pr = mapPr(raw, [], "approved");
  assert.equal(pr.state, "open");
  assert.equal(pr.mergeable, "clean");
  assert.equal(pr.checksOverall, "none");
  assert.equal(mapPr({ ...raw, draft: true }, [], "none").state, "draft");
  assert.equal(mapPr({ ...raw, state: "closed", merged_at: "2026-01-01T00:00:00Z" }, [], "none").state, "merged");
  assert.equal(mapPr({ ...raw, state: "closed" }, [], "none").state, "closed");
});

test("latest workflow run and remote parsing", () => {
  assert.equal(mapLatestRun({ workflow_runs: [] }), null);
  assert.deepEqual(
    mapLatestRun({
      workflow_runs: [{ id: 1, name: "CI", status: "completed", conclusion: "success", html_url: "https://x" }]
    }),
    {
      name: "CI",
      conclusion: "success",
      url: "https://x"
    }
  );
  assert.deepEqual(parseGitHubRemote("https://github.com/root-Shubh/sv_devtools.git"), {
    owner: "root-Shubh",
    name: "sv_devtools"
  });
  assert.deepEqual(parseGitHubRemote("git@github.com:root-Shubh/sv_devtools.git"), {
    owner: "root-Shubh",
    name: "sv_devtools"
  });
  assert.deepEqual(parseGitHubRemote("https://tok@github.com/o/r"), { owner: "o", name: "r" });
  assert.equal(parseGitHubRemote("https://gitlab.com/o/r.git"), null);
});

function recorder(routes: Record<string, unknown>) {
  const calls: { method: string; url: string; headers: Headers; body?: string }[] = [];
  const f: FetchLike = async (url, init) => {
    calls.push({
      method: init?.method ?? "GET",
      url,
      headers: new Headers(init?.headers),
      body: init?.body as string | undefined
    });
    const path = url.replace(/^https?:\/\/[^/]+/, "");
    const hit = routes[`${init?.method ?? "GET"} ${path}`];
    if (hit === undefined) return new Response("nope", { status: 404 });
    return new Response(JSON.stringify(hit), { status: 200 });
  };
  return { f, calls };
}

test("JiraClient sends basic auth and posts a transition by id", async () => {
  const { f, calls } = recorder({
    "GET /rest/api/3/issue/SVDEV-63?fields=summary,status,assignee": issueFixture,
    "POST /rest/api/3/issue/SVDEV-63/transitions": {},
    "POST /rest/api/3/issue/SVDEV-63/comment": {},
    "POST /rest/api/3/issue": { key: "SVDEV-64" }
  });
  const j = new JiraClient({ baseUrl: "https://x.atlassian.net/", email: "a@b.c", token: "TOK", fetch: f });
  assert.equal((await j.getIssue("SVDEV-63")).summary, "Dev Flow");
  assert.equal(calls[0].headers.get("authorization"), `Basic ${Buffer.from("a@b.c:TOK").toString("base64")}`);
  await j.transition("SVDEV-63", "41");
  assert.deepEqual(JSON.parse(calls[1].body as string), { transition: { id: "41" } });
  await j.comment("SVDEV-63", "PR:", "https://github.com/o/r/pull/1");
  assert.match(calls[2].body as string, /"href":"https:\/\/github.com\/o\/r\/pull\/1"/);
  assert.equal(await j.createIssue("SVDEV", "Story", "s"), "SVDEV-64");
  await assert.rejects(() => j.transition("SVDEV-63", "4; drop"));
  await assert.rejects(() => j.getIssue("../etc"));
});

test("GitHubClient finds a PR with checks and reviews, never leaking the token in errors", async () => {
  const sha = "a".repeat(40);
  const { f } = recorder({
    "GET /repos/o/r/pulls?state=all&per_page=5&head=o%3Afeature-SVDEV-63": [{ number: 7, state: "open" }],
    "GET /repos/o/r/pulls/7": {
      number: 7,
      title: "t",
      html_url: "https://github.com/o/r/pull/7",
      state: "open",
      mergeable_state: "clean",
      head: { sha }
    },
    [`GET /repos/o/r/commits/${sha}/check-runs?per_page=50`]: {
      check_runs: [{ name: "ci", status: "completed", conclusion: "success" }]
    },
    "GET /repos/o/r/pulls?state=all&per_page=5&head=o%3Afeature-none": [],
    "GET /repos/o/r/pulls/7/reviews?per_page=50": [{ user: { login: "z" }, state: "APPROVED" }]
  });
  const gh = new GitHubClient({ token: "SECRET-TOKEN", fetch: f });
  const pr = await gh.findPr("o", "r", "feature-SVDEV-63");
  assert.equal(pr?.checksOverall, "success");
  assert.equal(pr?.review, "approved");
  assert.equal(await gh.findPr("o", "r", "feature-none"), null);
  await assert.rejects(
    () => gh.latestRun("o", "r", "x"),
    (e: Error) => e instanceof ApiError && !e.message.includes("SECRET-TOKEN")
  );
});

test("createPr always targets develop and refuses a protected head", async () => {
  const { f, calls } = recorder({ "POST /repos/o/r/pulls": { number: 9, html_url: "https://github.com/o/r/pull/9" } });
  const gh = new GitHubClient({ token: "t", fetch: f });
  assert.deepEqual(await gh.createPr("o", "r", { title: "t", body: "b", head: "feature-SVDEV-1" }), {
    number: 9,
    url: "https://github.com/o/r/pull/9"
  });
  assert.equal(JSON.parse(calls[0].body as string).base, "develop");
  await assert.rejects(() => gh.createPr("o", "r", { title: "t", body: "b", head: "master" }), /protected/);
  await assert.rejects(() => gh.createPr("o", "r", { title: "t", body: "b", head: "develop" }), /protected/);
});

test("compareAhead maps ahead_by and treats 404 as unknown", async () => {
  const { f } = recorder({ "GET /repos/o/r/compare/qa...develop": { ahead_by: 4 } });
  const gh = new GitHubClient({ token: "t", fetch: f });
  assert.equal(await gh.compareAhead("o", "r", "qa", "develop"), 4);
  assert.equal(await gh.compareAhead("o", "r", "staging", "qa"), null);
});

test("works against a local http server (real fetch, port 0)", async () => {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url} ${req.headers.authorization ?? ""}`);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ ahead_by: 2 }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as AddressInfo;
    const gh = new GitHubClient({ token: "tok", baseUrl: `http://127.0.0.1:${port}` });
    assert.equal(await gh.compareAhead("o", "r", "qa", "develop"), 2);
    assert.deepEqual(seen, ["GET /repos/o/r/compare/qa...develop Bearer tok"]);
  } finally {
    server.close();
  }
});
