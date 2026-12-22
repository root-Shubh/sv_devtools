import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { buildIssuesHtml } from "../ui/terminalIssuesHtml";

// A stand-in for the parts of the vscode API the terminal monitor uses.
type Handler = (e: never) => unknown;
const handlers: Record<string, Handler> = {};
const listen = (name: string) => (f: Handler) => {
  handlers[name] = f;
  return { dispose: () => undefined };
};
class Emitter {
  private fns: (() => void)[] = [];
  event = (f: () => void) => (this.fns.push(f), { dispose: () => undefined });
  fire = () => this.fns.forEach((f) => f());
  dispose = () => undefined;
}
const fake = {
  EventEmitter: Emitter,
  StatusBarAlignment: { Left: 1 },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeIcon: class {
    constructor(
      public id: string,
      public color?: unknown
    ) {}
  },
  ThemeColor: class {
    constructor(public id: string) {}
  },
  TreeItem: class {
    description?: string;
    contextValue?: string;
    constructor(
      public label: string,
      public state = 0
    ) {}
  },
  workspace: { getConfiguration: () => ({ get: (_k: string, fallback: unknown) => fallback }) },
  window: {
    onDidStartTerminalShellExecution: listen("start"),
    onDidEndTerminalShellExecution: listen("end"),
    onDidCloseTerminal: listen("close"),
    onDidOpenTerminal: listen("open"),
    terminals: [{ name: "already open" }, { name: "Agent: Claude Code" }],
    createOutputChannel: () => ({ error: () => undefined, warn: () => undefined, dispose: () => undefined }),
    createStatusBarItem: () => ({ show: () => undefined, hide: () => undefined, dispose: () => undefined })
  }
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? fake : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { TerminalMonitor } = require("../terminal/monitor") as typeof import("../terminal/monitor");
Module._load = load;

const wait = (ms = 450) => new Promise((r) => setTimeout(r, ms));
const terminal = (name: string) => ({ name });
const run = (term: object, command: string, chunks: string[], gate?: Promise<void>) => {
  const execution = {
    commandLine: { value: command },
    async *read() {
      for (const [i, c] of chunks.entries()) {
        if (i === 1 && gate) await gate;
        yield c;
      }
    }
  };
  void handlers.start({ terminal: term, execution } as never);
  return execution;
};
const finish = (execution: object, exitCode: number) => handlers.end({ execution, exitCode } as never);
const lines = (s: { runs: { findings: { line: string }[] }[] }) => s.runs[0].findings.map((f) => f.line);

const monitor = new TerminalMonitor();
const web = terminal("zsh");
const api = terminal("api");
const startup = monitor.all().map((s) => s.name);
// The other tests start from an empty list.
for (const s of monitor.all()) handlers.close(s.terminal as never);

test("each open terminal is its own section, with its issues under it", async () => {
  const build = run(web, "npm run build", ["src/a.ts(1,1): error TS2322: Bad\n", "done\n"]);
  const server = run(api, "node server.js", ["Error: listen EADDRINUSE :::3000\n"]);
  await wait();
  finish(build, 1);
  finish(server, 1);
  const sections = monitor.getChildren();
  assert.deepEqual(sections.map((s) => monitor.getTreeItem(s).label).sort(), ["api", "zsh"]);
  const [section] = sections.filter((s) => monitor.getTreeItem(s).label === "zsh");
  const [command] = monitor.getChildren(section);
  const [issue] = monitor.getChildren(command);
  assert.match(String(monitor.getTreeItem(issue).label), /TS2322/);
  assert.equal(
    (monitor.getTreeItem(issue) as { command?: { command: string } }).command?.command,
    "devtool.terminal.analyse"
  );
});

test("clearing one terminal removes its issues but keeps the terminal listed", () => {
  const zsh = monitor.all().find((s) => s.name === "zsh")!;
  monitor.clear(zsh);
  assert.deepEqual(
    monitor
      .all()
      .map((s) => s.name)
      .sort(),
    ["api", "zsh"]
  );
  assert.deepEqual(monitor.counts(zsh), { errors: 0, warnings: 0 });
  assert.equal(monitor.getTreeItem(zsh).description, "no issues");
  assert.equal(monitor.counts(monitor.all().find((s) => s.name === "api")!).errors, 1);
});

test("clear all removes every issue and every terminal stays", () => {
  monitor.clear();
  assert.equal(monitor.all().length, 2);
  assert.equal(monitor.latestProblem(), undefined);
});

test("a command that is still running keeps going after a clear and shows only what it prints next", async () => {
  let release = () => undefined as void;
  const gate = new Promise<void>((r) => (release = r));
  run(web, "npm run dev", ["error: first\n", "error: second\n"], gate);
  await wait();
  const session = monitor.all().find((s) => s.name === "zsh")!;
  assert.deepEqual(lines(session), ["error: first"]);
  monitor.clear(session);
  assert.equal(session.runs.length, 1);
  assert.deepEqual(lines(session), []);
  release();
  await wait();
  assert.deepEqual(lines(session), ["error: second"]);
});

test("a closed terminal is no longer listed", () => {
  handlers.close(web as never);
  assert.deepEqual(
    monitor.all().map((s) => s.name),
    ["api"]
  );
});

test("terminals are listed before they run anything, except agent terminals", () => {
  assert.deepEqual(startup, ["already open"]);
  handlers.open(terminal("fresh") as never);
  handlers.open(terminal("Agent: Codex CLI") as never);
  const fresh = monitor.all().find((s) => s.name === "fresh")!;
  assert.equal(monitor.getTreeItem(fresh).description, "no issues");
  assert.ok(!monitor.all().some((s) => s.name.startsWith("Agent: ")));
});

// Just enough of a page to run the script and look at what it drew.
class Node {
  children: Node[] = [];
  style: Record<string, string> = {};
  classList = { toggle: () => undefined };
  open = false;
  ontoggle?: () => void;
  text = "";
  constructor(readonly tag: string) {}
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  appendChild(child: Node) {
    this.children.push(child);
    return child;
  }
  append(...children: Node[]) {
    this.children.push(...children);
  }
  setAttribute() {}
  all(tag: string): Node[] {
    return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]);
  }
}

test("expanded library frames stay expanded when new output arrives", () => {
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(buildIssuesHtml("abc"))![1];
  const byId: Record<string, Node> = {};
  let receive: (e: object) => void = () => undefined;
  vm.runInNewContext(script, {
    acquireVsCodeApi: () => ({ postMessage: () => undefined }),
    document: {
      getElementById: (id: string) => (byId[id] ??= new Node("div")),
      createElement: (tag: string) => new Node(tag)
    },
    window: { addEventListener: (_: string, f: (e: object) => void) => (receive = f) }
  });
  const data = {
    type: "state",
    sessions: [],
    selected: { session: 1, run: 2, line: "Error: x" },
    detail: {
      analysis: {
        severity: "error",
        frames: [{ kind: "library", text: "at load (node:internal)" }],
        context: [],
        causes: [],
        steps: [],
        ticks: "e",
        position: 0
      }
    }
  };
  const group = () => byId.detail.all("details")[0];
  receive({ data });
  assert.equal(group().open, false);
  group().open = true;
  group().ontoggle!();
  receive({ data });
  assert.equal(group().open, true);
});

test("the Terminal Issues page has a strict policy, a valid script and no innerHTML", () => {
  const html = buildIssuesHtml("abc");
  assert.match(html, /default-src 'none'; style-src 'nonce-abc'; script-src 'nonce-abc';/);
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.doesNotMatch(script, /innerHTML/);
  for (const m of script.matchAll(/\$\("([a-z-]+)"\)/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
});

test.after(() => monitor.dispose());
