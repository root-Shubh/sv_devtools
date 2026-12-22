// Switching one Claude Code conversation between the chat and its terminal, with the real extension code, a
// stand-in for the claude program, and terminals whose shells are real processes so that ending them can be seen.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import { ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { sessionArgs } from "../ai/agents";
import { continuedIn } from "../ai/history";
import { alive, until, writeFakeClaude } from "./fakeClaude";
import { replyLine, userLine, writeSession } from "./sessionFixtures";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-side-"));
const fake = writeFakeClaude(dir);
const program = path.join(dir, process.platform === "win32" ? "claude.cmd" : "claude");
fs.writeFileSync(
  program,
  process.platform === "win32"
    ? `@"${process.execPath}" "${fake.script}" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "${fake.script}" "$@"\n`,
  { mode: 0o755 }
);
const claudeFolder = path.join(dir, ".claude");
const settings: Record<string, unknown> = {
  "ai.claudePath": program,
  "ai.quietSeconds": 0,
  "claude.folder": claudeFolder,
  "ai.customAgents": [{ id: "other", label: "Other", command: process.execPath, args: ["-v"], terminalArgs: ["-i"] }]
};

const shells: ChildProcess[] = [];
class Terminal {
  readonly sent: [string, boolean | undefined][] = [];
  exitStatus: object | undefined;
  shell = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  processId = Promise.resolve(this.shell.pid);
  constructor(readonly options: { name: string; cwd?: string; env?: Record<string, string> }) {
    shells.push(this.shell);
  }
  get name() {
    return this.options.name;
  }
  show() {}
  sendText(text: string, submit?: boolean) {
    this.sent.push([text, submit]);
  }
  dispose() {
    this.exitStatus = {};
    this.shell.kill();
  }
}

let terminals: Terminal[] = []; // what VS Code lists
const created: Terminal[] = [];
let closed: (t: Terminal) => void = () => undefined;
let ended: (e: object) => void = () => undefined;
const asked: string[] = [];
const told: string[] = [];
let answer: string | undefined;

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
    get terminals() {
      return terminals;
    },
    createTerminal: (options: Terminal["options"]) => {
      const terminal = new Terminal(options);
      terminals.push(terminal);
      created.push(terminal);
      return terminal;
    },
    onDidCloseTerminal: (f: typeof closed) => ((closed = f), nothing()),
    onDidEndTerminalShellExecution: (f: typeof ended) => ((ended = f), nothing()),
    registerWebviewViewProvider: (_: string, p: typeof provider) => ((provider = p), nothing()),
    showWarningMessage: async (message: string) => (asked.push(message), answer),
    showInformationMessage: async (message: string) => void told.push(message),
    createOutputChannel: () => ({ info: () => undefined, dispose: () => undefined }),
    createStatusBarItem: () => ({ show: () => undefined, hide: () => undefined, dispose: () => undefined })
  } as Record<string, unknown>,
  { get: (target, key: string) => (key in target ? target[key] : nothing) }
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
  languages: { getDiagnostics: () => [] },
  DiagnosticSeverity: { Warning: 1 },
  extensions: { getExtension: () => undefined },
  env: { shell: "bash" },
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
type Posted = {
  type: string;
  side?: string;
  open?: boolean;
  note?: string;
  items?: { user?: string; event?: { text?: string } }[];
  event?: { kind: string; text?: string };
  message?: string;
};
let posted: Posted[] = [];
let receive: (m: object) => void = () => undefined;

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
  receive({ type: "ready" });
  assert.ok(await until(() => posted.some((m) => m.type === "side")));
}
function close() {
  for (const s of context.subscriptions) s.dispose();
  context.subscriptions.length = 0;
}

const count = (type: string) => posted.filter((m) => m.type === type).length;
const last = (type: string) => posted.filter((m) => m.type === type).at(-1);
const side = () => last("side")?.side;
/** Posts a message and waits for the next reply of one kind. */
async function ask(message: object, type: string) {
  const before = count(type);
  receive(message);
  assert.ok(await until(() => count(type) > before), `no "${type}" after ${JSON.stringify(message)}`);
}
const send = (text: string, more: object = {}) =>
  ask({ type: "send", agent: "claude", mode: "read", text, context: [], ...more }, "done");
const toTerminal = (more: object = {}) =>
  ask({ type: "terminal", agent: "claude", mode: "read", text: "", context: [], ...more }, "side");
const toChat = async () => {
  await ask({ type: "chat" }, "side");
  await settle();
};
// Work queued behind a switch, such as reading the session file, has finished when a later request has.
async function settle() {
  await new Promise((r) => setTimeout(r, 150));
}
const saved = () => context.workspaceState.get("devtool.ai.claudeSession") as { id?: string } | undefined;
const command = (terminal: Terminal) => terminal.sent[0][0];
const flag = (line: string, name: string) => new RegExp(`${name} "?([^" ]+)`).exec(line)?.[1];
const drawn = () => (last("history")?.items ?? []).map((i) => i.user ?? i.event?.text);

// What Claude Code leaves on disk, as either side writes it.
const lines: Record<string, string[]> = {};
let clock = Date.now() - 100_000;
function wrote(id: string, text: string) {
  (lines[id] ??= []).push(userLine(text), replyLine(`re: ${text}`));
  clock += 1000;
  writeSession(claudeFolder, dir, id, lines[id], new Date(clock));
}

test.before(open);
test.after(() => {
  close();
  for (const shell of shells) shell.kill();
  Module._load = load;
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

let first = "";

test("Terminal ends the chat's process and resumes the same session with the same rights", async () => {
  await send("in the chat");
  first = saved()!.id!;
  wrote(first, "in the chat");
  const pid = fake.starts()[0].start!;
  await toTerminal();
  assert.ok(!alive(pid), "the chat's CLI is still running");
  assert.equal(side(), "terminal");
  assert.equal(created.length, 1);
  const terminal = created[0];
  assert.equal(flag(command(terminal), "--resume"), first);
  assert.equal(flag(command(terminal), "--permission-mode"), "plan");
  assert.match(command(terminal), /--mcp-config .*--allowedTools "mcp__devtool__/);
  assert.equal(terminal.options.cwd, dir);
  assert.ok(terminal.options.env!.DEVTOOL_MCP_TOKEN);
  assert.match(terminal.name, /^Agent: Claude Code \(/);
});

test("nothing is sent from the chat while the terminal is live, unless it is closed first", async () => {
  answer = undefined;
  const starts = fake.starts().length;
  receive({ type: "send", agent: "claude", mode: "read", text: "stale page", context: [] });
  assert.ok(await until(() => asked.length === 1));
  await settle();
  assert.equal(fake.starts().length, starts);
  assert.equal(created[0].exitStatus, undefined);
});

test("what was typed in the terminal is shown after switching back, and the terminal is kept and reused", async () => {
  wrote(first, "typed in the terminal");
  await toChat();
  assert.equal(side(), "chat");
  assert.equal(last("side")!.open, true);
  assert.ok(drawn().includes("typed in the terminal"));
  for (let i = 0; i < 3; i++) {
    await toTerminal({ text: i === 0 ? "half typed" : "" });
    await toChat();
  }
  assert.equal(created.length, 1);
  assert.equal(created[0].exitStatus, undefined);
  assert.deepEqual(created[0].sent[1], ["half typed", false]);
  assert.equal(saved()!.id, first);
});

test("a message from the chat ends the terminal, reads what it wrote and resumes", async () => {
  wrote(first, "typed after switching back");
  const shell = created[0].shell.pid!;
  await send("from the chat again");
  assert.ok(!alive(shell), "the terminal is still running");
  assert.ok(created[0].exitStatus);
  assert.ok(drawn().includes("typed after switching back"));
  const argv = fake.starts().at(-1)!.argv!;
  assert.equal(argv[argv.indexOf("--resume") + 1], first);
  assert.equal(last("side")!.open, false);
});

test("closing the terminal returns the conversation to the chat", async () => {
  await toTerminal();
  const terminal = created.at(-1)!;
  wrote(first, "said before closing");
  const before = count("history");
  terminal.dispose();
  terminals = terminals.filter((t) => t !== terminal);
  closed(terminal);
  assert.ok(await until(() => count("history") > before));
  assert.equal(side(), "chat");
  assert.equal(last("side")!.open, false);
  assert.ok(drawn().includes("said before closing"));
});

test("a reply that is running is not switched away from", async () => {
  const before = created.length;
  receive({ type: "send", agent: "claude", mode: "read", text: "hang", context: [] });
  assert.ok(await until(() => posted.at(-1)?.event?.text?.trim() === "working"));
  receive({ type: "terminal", agent: "claude", mode: "read", text: "", context: [] });
  assert.ok(await until(() => told.some((m) => /Press Stop/.test(m))));
  assert.equal(created.length, before);
  await ask({ type: "stop" }, "done");
});

test("full access is confirmed before a terminal gets it", async () => {
  const before = created.length;
  answer = undefined;
  const questions = asked.length;
  receive({ type: "terminal", agent: "claude", mode: "full", text: "", context: [] });
  assert.ok(await until(() => asked.length > questions));
  await settle();
  assert.equal(created.length, before);
  assert.match(asked.at(-1)!, /full access/);
});

test("another mode starts the terminal again, and the old one goes", async () => {
  await toTerminal();
  const old = created.at(-1)!;
  await toChat();
  await toTerminal({ mode: "auto" });
  assert.ok(old.exitStatus);
  assert.equal(flag(command(created.at(-1)!), "--permission-mode"), "acceptEdits");
  assert.equal(flag(command(created.at(-1)!), "--resume"), first);
});

test("a CLI that has left the shell is started again in the same terminal", async () => {
  const terminal = created.at(-1)!;
  const before = created.length;
  ended({ terminal, execution: { commandLine: { value: command(terminal) } } });
  await settle();
  await toChat();
  await toTerminal({ mode: "auto" });
  assert.equal(created.length, before);
  assert.equal(flag(terminal.sent.at(-1)![0], "--resume"), first);
});

test("New and History ask before they close a live terminal", async () => {
  const terminal = created.at(-1)!;
  answer = undefined;
  let questions = asked.length;
  receive({ type: "clear" });
  assert.ok(await until(() => asked.length > questions));
  await settle();
  assert.equal(terminal.exitStatus, undefined);
  assert.equal(saved()!.id, first);

  wrote("another-session-1", "an older talk");
  await ask({ type: "history", seq: 1, query: "", all: false }, "sessions");
  assert.ok(await until(() => !!(last("sessions") as { done?: boolean }).done));
  questions = asked.length;
  receive({ type: "openSession", id: "another-session-1" });
  assert.ok(await until(() => asked.length > questions));
  await settle();
  assert.equal(terminal.exitStatus, undefined);

  answer = "Close terminal";
  await ask({ type: "openSession", id: "another-session-1" }, "history");
  assert.ok(!alive(terminal.shell.pid!));
  assert.equal(saved()!.id, "another-session-1");

  await toTerminal();
  await ask({ type: "clear" }, "cleared");
  assert.ok(!alive(created.at(-1)!.shell.pid!));
  assert.equal(saved(), undefined);
});

let fresh = "";

test("before the first message the terminal starts a session under a new id", async () => {
  await toTerminal();
  const terminal = created.at(-1)!;
  fresh = flag(command(terminal), "--session-id")!;
  assert.match(fresh, /^[0-9a-f-]{36}$/);
  assert.equal(flag(command(terminal), "--resume"), undefined);
  const before = created.length;
  await toChat(); // nothing said yet
  await toTerminal();
  await toChat();
  assert.equal(created.length, before);
  wrote(fresh, "the first words");
  await toTerminal();
  await toChat();
  assert.ok(drawn().includes("the first words"));
  assert.equal(saved()!.id, fresh);
  await send("and on");
  const argv = fake.starts().at(-1)!.argv!;
  assert.equal(argv[argv.indexOf("--resume") + 1], fresh);
});

test("a CLI that carries on under a new id is followed", async () => {
  wrote(fresh, "and on");
  await toTerminal();
  // The fork holds the earlier messages, and the old file is left as it was.
  writeSession(claudeFolder, dir, "forked-session-1", [...lines[fresh], userLine("after the fork")]);
  await toChat();
  assert.ok(drawn().includes("after the fork"));
  assert.equal(saved()!.id, "forked-session-1");
  lines["forked-session-1"] = [...lines[fresh], userLine("after the fork")];
});

test("a terminal that lived through a reload is found again, with the side it had", async () => {
  await toTerminal();
  const terminal = created.at(-1)!;
  close();
  assert.ok(alive(terminal.shell.pid!), "reload must leave the terminal running");
  // VS Code hands back another object for the same process.
  const again = Object.assign(Object.create(Terminal.prototype), terminal) as Terminal;
  terminals = [again];
  posted = [];
  await open();
  assert.equal(side(), "terminal");
  wrote("forked-session-1", "typed after the reload");
  await toChat();
  assert.ok(drawn().includes("typed after the reload"));
  await toTerminal();
  assert.equal(created.at(-1), terminal, "a second terminal was made");
});

test("while the terminal is not yet handed back after a reload, nothing else writes", async () => {
  const terminal = created.at(-1)!;
  close();
  terminals = [];
  posted = [];
  await open();
  const starts = fake.starts().length;
  const questions = asked.length;
  receive({ type: "send", agent: "claude", mode: "read", text: "too soon", context: [] });
  assert.ok(await until(() => asked.length > questions));
  await settle();
  assert.equal(fake.starts().length, starts);
  assert.ok(alive(terminal.shell.pid!));
});

test("after VS Code restarts the revived terminal has no CLI, so the chat is live", async () => {
  const terminal = created.at(-1)!;
  close();
  terminal.dispose();
  assert.ok(await until(() => !alive(terminal.shell.pid!)));
  terminals = [new Terminal({ name: terminal.name })];
  posted = [];
  await open();
  assert.equal(side(), "chat");
  assert.equal(last("side")!.open, false);
  await send("after the restart");
  assert.equal(terminals[0].exitStatus, undefined, "the revived shell is not ours to close");
});

test("another agent's Terminal opens its own, as before", async () => {
  const sides = count("side");
  const before = created.length;
  receive({ type: "terminal", agent: "other", mode: "read", text: "", context: [] });
  assert.ok(await until(() => created.length > before));
  assert.equal(created.at(-1)!.name, "Agent: Other");
  assert.doesNotMatch(command(created.at(-1)!), /--resume|--session-id/);
  assert.equal(count("side"), sides);
});

test("only a session that holds this one's last message counts as carrying it on", async () => {
  const folder = path.join(dir, "continued");
  const before = new Date(Date.now() - 60_000);
  const own = [userLine("mine"), replyLine("my answer")];
  const file = writeSession(folder, dir, "session-own-1", own, before);
  const session = { id: "session-own-1", file, modified: before.getTime(), size: 1 };
  writeSession(folder, dir, "session-unrelated", [userLine("something else")]);
  assert.equal(await continuedIn(session, before.getTime() + 1000), undefined);
  writeSession(folder, dir, "session-fork-1", [...own, userLine("further")]);
  assert.equal((await continuedIn(session, before.getTime() + 1000))?.id, "session-fork-1");
  // A session that was written itself has not been left behind.
  assert.equal(await continuedIn({ ...session, modified: Date.now() }, before.getTime() + 1000), undefined);
});

test("the terminal gets the chat's permission mode, and reference folders only when read only", () => {
  const id = { id: "abcdefgh", isNew: false };
  assert.deepEqual(sessionArgs(id, ["/ref"], "read"), [
    "--resume",
    "abcdefgh",
    "--permission-mode",
    "plan",
    "--add-dir",
    "/ref"
  ]);
  assert.deepEqual(sessionArgs({ ...id, isNew: true }, ["/ref"], "full"), [
    "--session-id",
    "abcdefgh",
    "--permission-mode",
    "bypassPermissions"
  ]);
});
