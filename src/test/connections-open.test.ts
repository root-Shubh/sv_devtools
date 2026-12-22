// Connect and Open from the Connections page: what reaches the terminal for each kind of setup.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as path from "node:path";

const state = new Map<string, unknown>();
const settings = new Map<string, unknown>();
const terminals: {
  options: { name: string; shellPath?: string; shellArgs?: string[] };
  sent: string[];
  shown: boolean;
}[] = [];
const errors: string[] = [];
let receive: (msg: object) => void = () => undefined;

const fake = {
  EventEmitter: class {
    event = () => undefined;
    fire = () => undefined;
  },
  Uri: { joinPath: () => ({}) },
  ViewColumn: { Active: 1 },
  CancellationError: class extends Error {},
  workspace: {
    workspaceFolders: undefined,
    getConfiguration: () => ({ get: (key: string, fallback: unknown) => settings.get(key) ?? fallback })
  },
  window: {
    showErrorMessage: async (message: string) => void errors.push(message),
    createTerminal: (options: (typeof terminals)[number]["options"]) => {
      const t = { options, sent: [] as string[], shown: false };
      terminals.push(t);
      return { show: () => (t.shown = true), sendText: (text: string) => t.sent.push(text) };
    },
    createWebviewPanel: () => ({
      reveal: () => undefined,
      onDidDispose: () => undefined,
      webview: {
        set html(_: string) {},
        onDidReceiveMessage: (f: (msg: object) => void) => (receive = f),
        postMessage: async () => true
      }
    })
  }
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? fake : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Connections } = require("../ui/connections") as typeof import("../ui/connections");
Module._load = load;

const connections = new Connections({
  globalState: {
    get: (key: string, fallback: unknown) => state.get(key) ?? fallback,
    update: async (key: string, value: unknown) => void state.set(key, value)
  },
  secrets: { get: async () => undefined }
} as never);
connections.show();

const connect = async (server: object, set: Record<string, string> = {}) => {
  settings.clear();
  for (const [k, v] of Object.entries(set)) settings.set(k, v);
  state.set("devtool.ssh", [server]);
  terminals.length = errors.length = 0;
  receive({ type: "open", kind: "ssh", name: "web" });
  await new Promise((r) => setTimeout(r, 20));
};
const server = { name: "web", host: "example.com", user: "me", port: 2222 };

// A program that certainly exists, at a path with a space in it on Windows.
const program = process.execPath;

test("Connect with ssh at a chosen location opens a terminal that runs it directly", async () => {
  await connect({ ...server, identityFile: path.join(path.sep, "keys", "id") }, { "ssh.path": program });
  assert.deepEqual(errors, []);
  assert.equal(terminals.length, 1);
  assert.ok(terminals[0].shown);
  assert.equal(terminals[0].options.name, "SSH: web");
  assert.equal(terminals[0].options.shellPath, program);
  assert.ok(terminals[0].options.shellArgs!.includes("me@example.com"));
  assert.ok(terminals[0].options.shellArgs!.includes("2222"));
});

test("Connect with a custom command fills in the server", async () => {
  await connect(server, { "ssh.command": `"${program}" -P {port} {target}` });
  assert.deepEqual(errors, []);
  assert.deepEqual(terminals[0].options.shellArgs, ["-P", "2222", "me@example.com"]);
});

test("Connect that cannot run says why instead of doing nothing", async () => {
  await connect(server, { "ssh.path": path.join(path.sep, "no", "such", "ssh") });
  assert.equal(terminals.length, 0);
  assert.match(errors[0], /SSH client was not found/);
  await connect({ ...server, host: "-oProxyCommand=calc" }, { "ssh.path": program });
  assert.equal(terminals.length, 0);
  assert.match(errors[0], /Invalid SSH host/);
});
