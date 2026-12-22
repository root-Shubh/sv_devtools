import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as path from "node:path";
import { buildChatHtml } from "../ai/chatHtml";
import { loadPty, PanelTerminal, PtyLibrary } from "../ui/panelTerminal";
import type { LiveTerminal } from "../ui/sessionTerminal";

function fake() {
  const runs: { args: unknown; env: Record<string, string>; cols: number; written: string[]; size?: number[] }[] = [];
  let emit: { data: (d: string) => void; exit: (code: number) => void };
  const library: PtyLibrary = {
    spawn: (_file, args, options) => {
      const o = options as { env: Record<string, string>; cols: number };
      const run = { args, env: o.env, cols: o.cols, written: [] as string[], size: undefined as number[] | undefined };
      runs.push(run);
      let data: (d: string) => void = () => undefined;
      let exit: (e: { exitCode: number }) => void = () => undefined;
      emit = { data: (d) => data(d), exit: (exitCode) => exit({ exitCode }) };
      return {
        pid: 0, // never a real process, so that ending it ends nothing
        onData: (f) => (data = f),
        onExit: (f) => (exit = f),
        write: (d) => run.written.push(d),
        resize: (c, r) => (run.size = [c, r]),
        kill: () => exit({ exitCode: 1 })
      };
    }
  };
  const drawn: string[] = [];
  const closed: LiveTerminal[] = [];
  const terminal = new PanelTerminal(library, {
    output: (data, reset) => (reset ? (drawn.length = 0) : drawn.push(data)),
    closed: (was) => closed.push(was)
  });
  return { terminal, runs, drawn, closed, emit: () => emit };
}
const live = { id: "abc", mode: "read" as const, side: "terminal" as const, since: 1, read: 0 };
const options = { name: "Agent", env: { ELECTRON_RUN_AS_NODE: "1", MINE: "x" } };

test("the CLI runs in a pseudo-terminal: output is drawn and kept, typing and size reach it", async () => {
  const f = fake();
  f.terminal.resize(120, 40);
  await f.terminal.start(options, "claude --resume abc", live);
  assert.match(String(f.runs[0].args), /claude --resume abc/);
  assert.equal(f.runs[0].env.MINE, "x");
  assert.equal(f.runs[0].env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(f.runs[0].cols, 120);
  f.emit().data("hello");
  f.terminal.input("hi\r");
  f.terminal.show("two\nlines");
  f.terminal.resize("junk", 5000);
  assert.deepEqual(f.drawn, ["hello"]);
  assert.equal(f.terminal.screen, "hello");
  assert.deepEqual(f.runs[0].written, ["hi\r", "two lines"]);
  assert.deepEqual(f.runs[0].size, [120, 1000]);
  assert.equal(await f.terminal.find(), "open");
});

test("leaving the CLI hands the conversation back, and a failure stays on screen", async () => {
  const f = fake();
  await f.terminal.start(options, "claude", live);
  f.emit().exit(0);
  assert.equal(f.closed[0].id, "abc");
  assert.equal(await f.terminal.find(), "none");

  await f.terminal.start(options, "claude", live);
  f.emit().exit(2);
  assert.equal(f.closed.length, 1);
  assert.equal(f.terminal.saved?.exited, true);
  assert.match(f.terminal.screen, /Exited with code 2/);
  f.terminal.restart("claude again");
  assert.equal(f.terminal.saved?.exited, false);
  assert.equal(f.terminal.screen, "");
});

test("closing ends the program without reporting it as left by the person", async () => {
  const f = fake();
  await f.terminal.start(options, "claude", live);
  await f.terminal.close();
  assert.equal(f.closed.length, 0);
  assert.equal(f.terminal.saved, undefined);
});

test("VS Code's library is looked for in its folders, and its absence is not an error", () => {
  const library = { spawn: () => undefined };
  const root = path.join("app");
  const found = loadPty(root, (id) => {
    if (id !== path.join(root, "node_modules", "node-pty")) throw new Error("not here");
    return library;
  });
  assert.equal(found, library as unknown as PtyLibrary);
  assert.equal(
    loadPty(root, () => {
      throw new Error("none");
    }),
    undefined
  );
  assert.equal(loadPty(undefined), undefined);
});

test("the page loads the terminal library only when the terminal is in the panel", () => {
  const plain = buildChatHtml("n");
  assert.doesNotMatch(plain, /unsafe-inline|<link/);
  const withTerminal = buildChatHtml("n", { scripts: ["vs://x/xterm.js"], style: "vs://x/x.css", cspSource: "vs://x" });
  assert.match(withTerminal, /<script nonce="n" src="vs:\/\/x\/xterm\.js">/);
  assert.match(withTerminal, /style-src vs:\/\/x 'unsafe-inline'; script-src 'nonce-n';/);
});
