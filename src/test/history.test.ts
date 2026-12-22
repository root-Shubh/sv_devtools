import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  findSession,
  ListOptions,
  loadTranscript,
  resolveClaudeFolder,
  SessionRow,
  SessionStore,
  sessionFiles
} from "../ai/history";
import { attachmentLine, replyLine, toolLine, toolResultLine, userLine, writeSession } from "./sessionFixtures";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-history-"));
const claude = path.join(root, ".claude");
const app = path.join(root, "app");
const other = path.join(root, "other");
const day = (n: number) => new Date(Date.UTC(2026, 0, n));

writeSession(
  claude,
  app,
  "aaaaaaaa-0001",
  [
    userLine("<local-command-caveat>Caveat: ignore</local-command-caveat>", { isMeta: true }),
    userLine("<command-name>/clear</command-name><command-message>clear</command-message>"),
    userLine("<system-reminder>be careful</system-reminder>\nFix the Login page"),
    replyLine("I will look at it.", "m1"),
    toolLine("t1", "Read", { file_path: path.join(app, "login.ts") }),
    toolResultLine("t1", "secretword only in a tool result"),
    attachmentLine("attachedword"),
    "{ damaged line",
    "",
    replyLine("The token expiry was wrong.", "m1"),
    userLine("subagent talk", { isSidechain: true }),
    userLine("[Request interrupted by user]")
  ],
  day(2)
);
writeSession(claude, path.join(app, "web"), "bbbbbbbb-0002", [userLine("Colours of the header")], day(3));
writeSession(
  claude,
  other,
  "cccccccc-0003",
  [
    userLine("deploy the database"),
    replyLine("Done."),
    JSON.stringify({ type: "custom-title", customTitle: "Release" })
  ],
  day(4)
);
writeSession(claude, app, "dddddddd-0004", [attachmentLine("nothing was said")], day(5));
// Sits next to a session in real folders, and is not one.
fs.writeFileSync(path.join(path.dirname(path.join(claude, "projects", "x")), "notes.txt"), "x");

test.after(() => fs.rmSync(root, { recursive: true, force: true }));

async function list(options: Partial<ListOptions> = {}, store = new SessionStore()) {
  const rows: SessionRow[] = [];
  await store.list(claude, { ...options, onRow: (r) => rows.push(r) });
  return rows;
}
const titles = (rows: SessionRow[]) => rows.map((r) => r.title);

test("the folder is the chosen one, then CLAUDE_CONFIG_DIR, then ~/.claude", () => {
  assert.equal(resolveClaudeFolder("", {}, root), claude);
  assert.equal(resolveClaudeFolder(undefined, { CLAUDE_CONFIG_DIR: other }, root), other);
  assert.equal(resolveClaudeFolder(claude, { CLAUDE_CONFIG_DIR: other }, root), claude);
  // Choosing the projects folder or the home folder is understood too.
  assert.equal(resolveClaudeFolder(path.join(claude, "projects"), {}, root), claude);
  assert.equal(resolveClaudeFolder(root, {}, root), claude);
});

test("sessions are listed newest first with title, count and folder; empty ones are left out", async () => {
  const rows = await list();
  assert.deepEqual(titles(rows), ["Release", "Colours of the header", "Fix the Login page"]);
  const login = rows[2];
  assert.equal(login.cwd, app);
  assert.equal(login.modified, day(2).getTime());
  // Two things typed (one a command) and one reply: its blocks share an id.
  assert.equal(login.count, 3);
});

test("one project's sessions include its subfolders and no other project", async () => {
  assert.deepEqual(titles(await list({ folders: [app] })), ["Colours of the header", "Fix the Login page"]);
  assert.deepEqual(await list({ folders: [path.join(root, "ap")] }), []);
});

test("search needs every word, ignores case, and shows the text around a match", async () => {
  const rows = await list({ query: "TOKEN login" });
  assert.deepEqual(titles(rows), ["Fix the Login page"]);
  assert.match(rows[0].snippet!, /token expiry|Login page/);
  assert.deepEqual(await list({ query: "token database" }), []);
  // Only what was said is searched.
  assert.deepEqual(await list({ query: "secretword" }), []);
  assert.deepEqual(await list({ query: "attachedword" }), []);
  assert.deepEqual(await list({ query: "careful" }), []);
  assert.deepEqual(titles(await list({ query: "release" })), ["Release"]);
});

test("a file is read again only when it changes", async () => {
  const store = new SessionStore();
  await list({}, store);
  const reads = store.reads;
  await list({ query: "token" }, store);
  await list({ query: "header" }, store);
  assert.equal(store.reads, reads);
  const file = (await findSession(claude, "bbbbbbbb-0002"))!.file;
  fs.appendFileSync(file, userLine("and the zebra footer") + "\n");
  assert.equal((await list({ query: "zebra" }, store)).length, 1);
  assert.equal(store.reads, reads + 1);
});

test("with no room to keep texts, search reads the files and still finds them", async () => {
  const store = new SessionStore(0);
  await list({ query: "token" }, store);
  const reads = store.reads;
  assert.equal((await list({ query: "token" }, store)).length, 1);
  assert.ok(store.reads > reads);
});

test("a superseded search stops", async () => {
  const abort = new AbortController();
  const rows: string[] = [];
  await assert.rejects(
    new SessionStore().list(claude, {
      signal: abort.signal,
      onRow: (r) => {
        rows.push(r.title);
        abort.abort();
      }
    }),
    { name: "AbortError" }
  );
  assert.equal(rows.length, 1);
});

test("listing stops at the limit and says so", async () => {
  const rows: SessionRow[] = [];
  assert.equal(await new SessionStore().list(claude, { limit: 2, onRow: (r) => rows.push(r) }), true);
  assert.equal(rows.length, 2);
});

test("only a session id finds a file", async () => {
  assert.ok(await findSession(claude, "cccccccc-0003"));
  assert.equal(await findSession(claude, "../../x/cccccccc-0003"), undefined);
  assert.equal(await findSession(claude, "eeeeeeee-0005"), undefined);
});

test("a folder without sessions is not an error", async () => {
  assert.deepEqual(await sessionFiles(path.join(root, "nowhere")), []);
});

test("a transcript holds messages and tool steps in order", async () => {
  const { items, cwd } = await loadTranscript((await findSession(claude, "aaaaaaaa-0001"))!.file);
  assert.equal(cwd, app);
  assert.deepEqual(
    items.map((i) => ("user" in i ? `you: ${i.user}` : i.event.kind)),
    ["you: /clear", "you: Fix the Login page", "text", "step", "stepDone", "text"]
  );
});

test("a long session of several megabytes is read a piece at a time, including very long lines", async () => {
  const big = "x".repeat(3_000_000);
  const lines = [userLine("start"), attachmentLine(big)];
  for (let i = 0; i < 500; i++) lines.push(userLine(`question ${i} ${"y".repeat(2000)}`), replyLine(`answer ${i}`));
  lines.push(replyLine(`${big} needle`, "last"));
  const file = writeSession(path.join(root, "big"), app, "ffffffff-0006", lines);
  const { items } = await loadTranscript(file);
  assert.equal(items.length, 1002);
  const rows: SessionRow[] = [];
  await new SessionStore().list(path.join(root, "big"), { query: "needle start", onRow: (r) => rows.push(r) });
  assert.equal(rows.length, 1);
});
