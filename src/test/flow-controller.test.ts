// The Dev Flow actions from start to finish: a real git repository, scripted dialogs and stand-in servers.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-flow-"));
const work = path.join(root, "work");
const bare = path.join(root, "origin.git");
const git = (...args: string[]) => execFileSync("git", args, { cwd: work, encoding: "utf8" });

execFileSync("git", ["init", "-q", "--bare", bare]);
execFileSync("git", ["init", "-q", "-b", "develop", work]);
git("config", "user.email", "t@example.com");
git("config", "user.name", "T");
git("config", "commit.gpgsign", "false");
git("remote", "add", "origin", "https://gitlab.com/g/app.git");
git("remote", "set-url", "--push", "origin", bare); // pushes stay on this computer
fs.writeFileSync(path.join(work, "a.txt"), "one\n");
git("add", "a.txt");
git("commit", "-qm", "start");
git("switch", "-qc", "feature-SVDEV-9");

const errors: string[] = [];
const notes: string[] = [];
let inputs: string[] = [];
let pick: string | undefined;
let confirmed = true;
const fake = {
  ProgressLocation: {},
  ConfigurationTarget: { Workspace: 2 },
  CancellationError: class extends Error {},
  Uri: { file: (f: string) => ({ fsPath: f }), parse: (u: string) => u },
  env: { openExternal: async () => true },
  commands: { executeCommand: async () => undefined },
  languages: { createDiagnosticCollection: () => ({ clear() {}, set() {}, dispose() {} }) },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: work } }],
    getWorkspaceFolder: () => undefined,
    onDidChangeConfiguration: () => ({ dispose() {} }),
    getConfiguration: () => ({
      get: (key: string) => ({ "jira.url": "https://x.atlassian.net", "jira.email": "a@b.c" })[key]
    })
  },
  window: {
    activeTextEditor: undefined,
    withProgress: async (_o: unknown, work: () => Promise<unknown>) => work(),
    onDidChangeWindowState: () => ({ dispose() {} }),
    showInputBox: async () => inputs.shift(),
    showQuickPick: async (items: ({ label: string } | string)[]) =>
      items.find((i) => (typeof i === "string" ? i : i.label) === pick),
    // A confirmation passes its button as the last argument.
    showWarningMessage: async (_title: string, options: unknown, action?: string) =>
      typeof options === "object" && confirmed ? action : undefined,
    showInformationMessage: async (message: string) => void notes.push(message),
    showErrorMessage: async (message: string) => void errors.push(message)
  }
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? fake : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { run, get } = require("../flow/controller") as typeof import("../flow/controller");
Module._load = load;

const asked: { method: string; url: string; body?: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: string, init: { method: string; body?: string }) => {
  asked.push({ method: init.method, url, body: init.body });
  const reply = url.includes("/transitions")
    ? { transitions: [{ id: "31", name: "Done", to: { name: "Done" } }] }
    : url.includes("/merge_requests?")
      ? [{ iid: 3, state: "opened" }]
      : url.includes("/merge_requests/3/approvals")
        ? {}
        : url.includes("/merge_requests")
          ? { iid: 3, web_url: "https://gitlab.com/g/app/-/merge_requests/3" }
          : {};
  return new Response(JSON.stringify(reply));
}) as typeof fetch;

test.after(() => {
  globalThis.fetch = realFetch;
  fs.rmSync(root, { recursive: true, force: true });
});

const context = { subscriptions: [], secrets: { get: async () => "tok-123456" } } as never;
const start = () => {
  errors.length = notes.length = asked.length = 0;
  confirmed = true;
  return get(context);
};

test("Commit refuses with nothing staged, then commits in the agreed form", async () => {
  start();
  await run(context, "commit");
  assert.match(errors[0], /Nothing is staged/);
  fs.writeFileSync(path.join(work, "a.txt"), "two\n");
  git("add", "a.txt");
  start();
  inputs = ["second line"];
  await run(context, "commit");
  assert.deepEqual(errors, []);
  assert.equal(git("log", "-1", "--format=%s").trim(), "SVDEV-9 #comment second line");
});

test("nothing is committed when the confirmation is refused", async () => {
  fs.writeFileSync(path.join(work, "a.txt"), "three\n");
  git("add", "a.txt");
  start();
  confirmed = false;
  inputs = ["not this"];
  await run(context, "commit");
  assert.equal(git("log", "-1", "--format=%s").trim(), "SVDEV-9 #comment second line");
  git("reset", "-q", "--hard");
});

test("Open PR on a GitLab origin pushes the branch and opens a merge request into develop", async () => {
  start();
  inputs = ["Add the thing", "unit tests"];
  await run(context, "openPr");
  assert.deepEqual(errors, []);
  const post = asked.find((a) => a.method === "POST")!;
  assert.equal(post.url, "https://gitlab.com/api/v4/projects/g%2Fapp/merge_requests");
  const body = JSON.parse(post.body!);
  assert.deepEqual(
    [body.source_branch, body.target_branch, body.title],
    ["feature-SVDEV-9", "develop", "SVDEV-9: Add the thing"]
  );
  assert.match(execFileSync("git", ["branch"], { cwd: bare, encoding: "utf8" }), /feature-SVDEV-9/);
  assert.match(notes[0], /Opened merge request !3/);
});

test("the merge request link is commented on the ticket, and the ticket can be moved", async () => {
  const flow = start();
  await flow.commentPr();
  const comment = asked.find((a) => a.url.endsWith("/issue/SVDEV-9/comment"))!;
  assert.match(comment.body!, /Merge request !3:/);
  start();
  pick = "Done";
  await flow.transition();
  const move = asked.find((a) => a.method === "POST" && a.url.endsWith("/transitions"))!;
  assert.deepEqual(JSON.parse(move.body!), { transition: { id: "31" } });
});

test("a protected branch can be neither committed to nor proposed", async () => {
  git("switch", "-q", "develop");
  start();
  await run(context, "commit");
  await run(context, "openPr");
  assert.match(errors[0], /protected branch/);
  assert.match(errors[1], /feature branch/);
  assert.equal(asked.length, 0);
});

test("the secret scan reports on staged changes", async () => {
  git("switch", "-q", "feature-SVDEV-9");
  start();
  await run(context, "scanStaged");
  assert.match(notes[0], /no findings/);
  start();
  await run(context, "scanTree");
  assert.match(notes[0], /0 finding/);
});
