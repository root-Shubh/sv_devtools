// Past sessions as the person uses them, with the real extension code, made-up session files and a stand-in
// for the claude program.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { until, writeFakeClaude } from "./fakeClaude";
import { replyLine, userLine, writeSession } from "./sessionFixtures";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-past-"));
const claude = path.join(dir, ".claude");
const app = path.join(dir, "app");
const other = path.join(dir, "other");
const gone = path.join(dir, "gone");
for (const folder of [app, other]) fs.mkdirSync(folder);
const fake = writeFakeClaude(dir);
// The stand-in also says where it ran and which Claude folder it was given.
fs.writeFileSync(
  fake.script,
  fs
    .readFileSync(fake.script, "utf8")
    .replace(
      "log({ start: process.pid, argv });",
      "log({ start: process.pid, argv: [...argv, 'cwd=' + process.cwd(), 'config=' + process.env.CLAUDE_CONFIG_DIR] });"
    )
);
const program = path.join(dir, process.platform === "win32" ? "claude.cmd" : "claude");
fs.writeFileSync(
  program,
  process.platform === "win32"
    ? `@"${process.execPath}" "${fake.script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fake.script}" "$@"\n`,
  { mode: 0o755 }
);

const long = Array.from({ length: 60 }, (_, i) => [userLine(`question ${i}`), replyLine(`answer ${i}`)]).flat();
writeSession(claude, app, "aaaaaaaa-long", long, new Date(2026, 0, 3));
writeSession(claude, other, "bbbbbbbb-other", [userLine("in the other project")], new Date(2026, 0, 2));
writeSession(claude, gone, "cccccccc-gone", [userLine("in a folder that was removed")], new Date(2026, 0, 1));

const settings: Record<string, unknown> = { "ai.claudePath": program, "ai.quietSeconds": 0, "claude.folder": claude };
const state = () => {
  const values = new Map<string, unknown>();
  return {
    get: (key: string, fallback?: unknown) => values.get(key) ?? fallback,
    update: async (key: string, value: unknown) => void values.set(key, value)
  };
};
const nothing = () => ({ dispose: () => undefined });
let provider: { resolveWebviewView(view: object): Promise<void> } | undefined;
let picked: string | undefined;

const window = new Proxy(
  {
    terminals: [],
    registerWebviewViewProvider: (_: string, p: typeof provider) => ((provider = p), nothing()),
    showOpenDialog: async () => (picked ? [{ fsPath: picked }] : undefined),
    createOutputChannel: () => ({ info: () => undefined, dispose: () => undefined })
  } as Record<string, unknown>,
  { get: (target, key: string) => target[key] ?? nothing }
);
const vscode = {
  EventEmitter: class {
    event = nothing;
    fire = () => undefined;
    dispose = () => undefined;
  },
  StatusBarAlignment: { Left: 1 },
  ConfigurationTarget: { Global: 1 },
  ThemeColor: class {},
  Uri: {
    file: (fsPath: string) => ({ fsPath }),
    joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: path.join(base.fsPath, ...parts) })
  },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: app } }],
    asRelativePath: (uri: string) => uri,
    getConfiguration: () => ({
      get: (key: string, fallback: unknown) => settings[key] ?? fallback,
      update: async (key: string, value: unknown) => void (settings[key] = value)
    }),
    onDidChangeConfiguration: nothing
  },
  commands: { registerCommand: nothing, executeCommand: async () => undefined },
  languages: { getDiagnostics: () => [] },
  DiagnosticSeverity: { Warning: 1 },
  extensions: { getExtension: () => undefined },
  env: {},
  window
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? vscode : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { registerHarness } = require("../ui/harness") as typeof import("../ui/harness");

const context = {
  subscriptions: [] as { dispose(): void }[],
  globalState: state(),
  workspaceState: state(),
  globalStorageUri: { fsPath: path.join(dir, "storage") },
  secrets: { get: async () => undefined }
};
interface Posted {
  type: string;
  seq?: number;
  rows?: { id: string; title: string; project: string }[];
  done?: boolean;
  note?: string;
  folder?: string;
  items?: { user?: string }[];
  earlier?: number;
  readOnly?: string;
  message?: string;
  selected?: string;
}
const posted: Posted[] = [];
let receive: (m: object) => void = () => undefined;
let api: ReturnType<typeof registerHarness>;

async function open() {
  api = registerHarness(context as never);
  await provider!.resolveWebviewView({
    webview: {
      set html(_: string) {},
      onDidReceiveMessage: (f: (m: object) => void) => (receive = f),
      postMessage: async (m: Posted) => posted.push(m)
    },
    onDidDispose: nothing
  });
  const before = posted.length;
  receive({ type: "ready" });
  assert.ok(await until(() => posted.length > before));
}
function close() {
  for (const s of context.subscriptions) s.dispose();
  context.subscriptions.length = 0;
}

let seq = 0;
async function list(query = "", all = false) {
  const n = ++seq;
  receive({ type: "history", seq: n, query, all });
  assert.ok(await until(() => posted.some((m) => m.type === "sessions" && m.seq === n && m.done)));
  const mine = posted.filter((m) => m.type === "sessions" && m.seq === n);
  return { ids: mine.flatMap((m) => m.rows!.map((r) => r.id)), last: mine.at(-1)! };
}
const histories = () => posted.filter((m) => m.type === "history");
async function openSession(id: string) {
  const before = histories().length;
  receive({ type: "openSession", id });
  assert.ok(await until(() => histories().length > before), "not shown");
  return histories().at(-1)!;
}
async function send(text: string) {
  const done = () => posted.filter((m) => m.type === "done" || m.type === "error").length;
  const before = done();
  receive({ type: "send", agent: "claude", mode: "read", text, context: [] });
  assert.ok(await until(() => done() > before), "no reply");
}
const lastStart = () => fake.starts().at(-1)!.argv!;
const said = (m: Posted) => m.items!.flatMap((i) => (i.user ? [i.user] : []));
const same = (a: string, b: string) => assert.equal(fs.realpathSync(a).toLowerCase(), fs.realpathSync(b).toLowerCase());

test.before(open);
test.after(() => {
  close();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("a session that was never listed cannot be opened", async () => {
  receive({ type: "openSession", id: "aaaaaaaa-long" });
  receive({ type: "openSession", id: path.join(claude, "projects") });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(histories().length, 0);
});

test("the open folder's sessions are listed, then every project on request", async () => {
  assert.deepEqual((await list()).ids, ["aaaaaaaa-long"]);
  assert.deepEqual((await list("", true)).ids, ["aaaaaaaa-long", "bbbbbbbb-other", "cccccccc-gone"]);
  assert.deepEqual((await list("removed folder", true)).ids, ["cccccccc-gone"]);
  assert.equal((await list("nothing-like-this")).ids.length, 0);
});

test("opening shows the latest part, earlier on request, and the reply resumes it in its folder", async () => {
  await list();
  const shown = await openSession("aaaaaaaa-long");
  assert.equal(shown.items!.length, 80);
  assert.equal(shown.earlier, 40);
  assert.equal(said(shown).at(-1), "question 59");
  assert.equal(fake.starts().length, 0, "nothing is sent by opening");
  assert.ok(await until(() => posted.some((m) => m.type === "agents" && m.selected === "claude")));

  receive({ type: "earlier" });
  assert.ok(await until(() => histories().length === 2));
  assert.equal(said(histories()[1])[0], "question 0");

  await send("carry on");
  const argv = lastStart();
  assert.equal(argv[argv.indexOf("--resume") + 1], "aaaaaaaa-long");
  same(argv.find((a) => a.startsWith("cwd="))!.slice(4), app);
  assert.ok(argv.includes(`config=${claude}`), "a chosen folder is passed to Claude Code");
  assert.deepEqual(fake.texts(), ["carry on"]);
});

test("a session from another project runs in that project's folder", async () => {
  await list("", true);
  await openSession("bbbbbbbb-other");
  await send("hello there");
  const argv = lastStart();
  assert.equal(argv[argv.indexOf("--resume") + 1], "bbbbbbbb-other");
  same(argv.find((a) => a.startsWith("cwd="))!.slice(4), other);
});

test("after a restart the chat shows the conversation that will be continued", async () => {
  close();
  posted.length = 0;
  await open();
  assert.ok(await until(() => histories().length === 1));
  assert.deepEqual(said(histories()[0]), ["in the other project"]);
  await send("still there?");
  same(
    lastStart()
      .find((a) => a.startsWith("cwd="))!
      .slice(4),
    other
  );
});

test("reloading reads the file again and the next message resumes with it", async () => {
  const file = path.join(
    claude,
    "projects",
    fs.readdirSync(path.join(claude, "projects")).find((d) => d.endsWith("other"))!,
    "bbbbbbbb-other.jsonl"
  );
  fs.appendFileSync(file, userLine("typed in a terminal") + "\n");
  const starts = fake.starts().length;
  const before = histories().length;
  assert.equal(await api.reloadSession(), true);
  assert.ok(await until(() => histories().length > before));
  assert.deepEqual(said(histories().at(-1)!), ["in the other project", "typed in a terminal"]);
  await send("back in the chat");
  assert.equal(fake.starts().length, starts + 1);
});

test("a session whose folder is gone is read only", async () => {
  await list("", true);
  const shown = await openSession("cccccccc-gone");
  assert.match(shown.readOnly!, /no longer exists/);
  const starts = fake.starts().length;
  await send("can I?");
  assert.match(posted.at(-1)!.message!, /Read only[\s\S]*Press New/);
  assert.equal(fake.starts().length, starts);
  assert.equal(context.workspaceState.get("devtool.ai.claudeSession"), undefined);
  receive({ type: "clear" });
  await send("new chat");
  assert.ok(!lastStart().includes("--resume"));
});

test("when nothing is found the folder can be chosen", async () => {
  settings["claude.folder"] = path.join(dir, "empty");
  const none = await list("", true);
  assert.deepEqual(none.ids, []);
  assert.equal(none.last.folder, path.join(dir, "empty"));
  picked = dir; // the folder that holds .claude is understood
  receive({ type: "chooseFolder" });
  assert.ok(await until(() => settings["claude.folder"] === claude));
  assert.equal((await list("", true)).ids.length, 3);
});

test("a folder with no sessions of its own shows all projects", async () => {
  const before = vscode.workspace.workspaceFolders;
  vscode.workspace.workspaceFolders = [{ uri: { fsPath: path.join(dir, "fresh") } }];
  const found = await list();
  vscode.workspace.workspaceFolders = before;
  assert.equal(found.ids.length, 3);
  assert.match(found.last.note!, /all projects/);
});
