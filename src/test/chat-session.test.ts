// The chat as the person uses it, with the real extension code and a stand-in for the claude program.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { alive, until, writeFakeClaude } from "./fakeClaude";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-chat-"));
const fake = writeFakeClaude(dir);
const program = path.join(dir, process.platform === "win32" ? "claude.cmd" : "claude");
fs.writeFileSync(
  program,
  process.platform === "win32"
    ? `@"${process.execPath}" "${fake.script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fake.script}" "$@"\n`,
  { mode: 0o755 }
);

const other = path.join(dir, "other.js");
fs.writeFileSync(other, "process.stdout.write('from the other agent')");
const settings: Record<string, unknown> = {
  "ai.claudePath": program,
  "ai.quietSeconds": 0,
  // Never the real ~/.claude.
  "claude.folder": path.join(dir, ".claude"),
  "ai.customAgents": [{ id: "other", label: "Other", command: process.execPath, args: [other] }]
};
const problems: unknown[] = [];
const state = () => {
  const values = new Map<string, unknown>();
  return {
    get: (key: string, fallback?: unknown) => values.get(key) ?? fallback,
    update: async (key: string, value: unknown) => void values.set(key, value)
  };
};
const nothing = () => ({ dispose: () => undefined });
let provider: { resolveWebviewView(view: object): Promise<void> } | undefined;

const window = new Proxy(
  {
    terminals: [],
    registerWebviewViewProvider: (_: string, p: typeof provider) => ((provider = p), nothing()),
    showWarningMessage: async () => "Allow full access",
    createOutputChannel: () => ({ info: () => undefined, dispose: () => undefined }),
    createStatusBarItem: () => ({ show: () => undefined, hide: () => undefined, dispose: () => undefined })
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
  ThemeColor: class {},
  Uri: { joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: path.join(base.fsPath, ...parts) }) },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: dir } }],
    asRelativePath: (uri: string) => uri,
    getConfiguration: () => ({ get: (key: string, fallback: unknown) => settings[key] ?? fallback }),
    onDidChangeConfiguration: nothing
  },
  commands: { registerCommand: nothing, executeCommand: async () => undefined },
  languages: { getDiagnostics: () => problems },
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
type Posted = { type: string; event?: { kind: string; text?: string; message?: string }; note?: string };
const posted: Posted[] = [];
let receive: (m: object) => void = () => undefined;

const done = () => posted.filter((m) => m.type === "done" || m.type === "error").length;
async function send(text: string, more: object = {}) {
  const before = done();
  receive({ type: "send", agent: "claude", mode: "read", text, context: [], ...more });
  assert.ok(await until(() => done() > before), "no reply");
  assert.deepEqual(
    posted.filter((m) => m.type === "error"),
    []
  );
}
const answered = () => posted.flatMap((m) => (m.event?.kind === "text" ? [m.event.text!.trim()] : []));
const argOf = (start: number, name: string) => {
  const argv = fake.starts()[start].argv!;
  return argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined;
};

// What VS Code does when a window opens.
async function open() {
  registerHarness(context as never);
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

test.before(async () => {
  // A session saved by an earlier window that has since been removed.
  await context.workspaceState.update("devtool.ai.claudeSession", { id: "gone-gone-gone" });
  await open();
});

test.after(() => {
  close();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

test("a saved session that is gone is replaced, and the person is told", async () => {
  await send("hello");
  assert.ok(posted.some((m) => m.event?.kind === "error" && /Starting a new one/.test(m.event.message!)));
  assert.equal(argOf(0, "--resume"), "gone-gone-gone");
  assert.equal(argOf(1, "--resume"), undefined);
  assert.equal(answered().at(-1), "echo: hello");
  receive({ type: "clear" });
  assert.ok(await until(() => !alive(fake.starts()[1].start!)));
  fake.clear();
  posted.length = 0;
});

test("the second message is only the new text, on the same process", async () => {
  await send("first question");
  await send("second question");
  assert.equal(fake.starts().length, 1);
  assert.deepEqual(fake.texts(), ["first question", "second question"]);
  assert.equal(argOf(0, "--permission-mode"), "plan");
  assert.ok(argOf(0, "--mcp-config"));
});

test("a mode change applies the new permission mode and keeps the conversation", async () => {
  await send("third", { mode: "auto" });
  assert.equal(argOf(1, "--permission-mode"), "acceptEdits");
  assert.ok(argOf(1, "--resume"));
  assert.equal(fake.texts().at(-1), "third");
});

test("a slash command goes through as typed", async () => {
  await send("/usage", { mode: "auto" });
  assert.equal(fake.texts().at(-1), "/usage");
  assert.equal(fake.starts().length, 2);
});

test("New chat ends the session", async () => {
  const pid = fake.starts()[1].start!;
  receive({ type: "clear" });
  assert.ok(await until(() => !alive(pid)));
  assert.equal(context.workspaceState.get("devtool.ai.claudeSession"), undefined);
  await send("fresh start");
  assert.equal(argOf(2, "--resume"), undefined);
  assert.equal(fake.texts().at(-1), "fresh start");
});

test("newly attached context and reference folders go with the text, once", async () => {
  problems.push(["a.ts", [{ severity: 0, message: "broken thing", range: { start: { line: 4 } } }]]);
  settings["ai.referenceFolders"] = [path.join(dir, "ref")];
  await send("why", { context: ["problems"] });
  assert.match(fake.texts().at(-1)!, /^why\n\nReference folders[\s\S]*a\.ts:5 broken thing/);
  await send("and now");
  assert.equal(fake.texts().at(-1), "and now");
  delete settings["ai.referenceFolders"];
});

test("what another agent said in between is passed on once", async () => {
  await send("ask the other", { agent: "other" });
  await send("back to claude");
  assert.match(fake.texts().at(-1)!, /^Earlier in this chat:[\s\S]*from the other agent[\s\S]*User: back to claude$/);
  assert.doesNotMatch(fake.texts().at(-1)!, /first question|fresh start/);
  await send("more");
  assert.equal(fake.texts().at(-1), "more");
});

test("a slash command does not count as having passed the chat on", async () => {
  await send("ask the other again", { agent: "other" });
  await send("/cost");
  await send("next question");
  assert.match(fake.texts().at(-1)!, /from the other agent[\s\S]*User: next question$/);
});

test("Stop ends the reply and the conversation carries on", async () => {
  const before = done();
  receive({ type: "send", agent: "claude", mode: "read", text: "hang", context: [] });
  assert.ok(await until(() => answered().at(-1) === "working"));
  const starts = fake.starts().length;
  receive({ type: "stop" });
  assert.ok(await until(() => done() > before));
  assert.equal(posted.at(-1)!.note, "Stopped.");
  await send("carry on");
  assert.equal(fake.starts().length, starts);
  assert.equal(answered().at(-1), "echo: carry on");
});

test("closing the extension leaves no CLI running, and the next window resumes the session", async () => {
  const pid = fake.starts().at(-1)!.start!;
  assert.ok(alive(pid));
  close();
  assert.ok(await until(() => !alive(pid)));
  const { id } = context.workspaceState.get("devtool.ai.claudeSession") as { id: string };
  await open();
  await send("after restart");
  assert.equal(argOf(fake.starts().length - 1, "--resume"), id);
  assert.equal(fake.texts().at(-1), "after restart");
});
