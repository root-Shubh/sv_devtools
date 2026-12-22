import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildClaudeManagerHtml } from "../ui/claudeManagerHtml";

// A stand-in for the parts of the vscode API the page uses. The folders are temporary ones.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "devtool-claude-host-")));
const posted: { type: string; [key: string]: unknown }[] = [];
const trashed: { fsPath: string; options: object }[] = [];
let receive: (msg: object) => void = () => undefined;
let answer: string | undefined;
let asked = 0;
const settings: Record<string, string> = {};

const fake = {
  Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath }) },
  ViewColumn: { Active: 1 },
  workspace: {
    workspaceFolders: [{ uri: { fsPath: path.join(root, "project") } }],
    getConfiguration: () => ({
      get: (key: string) => (key === "ai.env" ? { CLAUDE_CONFIG_DIR: path.join(root, "user") } : (settings[key] ?? ""))
    }),
    onDidSaveTextDocument: () => ({ dispose: () => undefined }),
    fs: { delete: async (uri: { fsPath: string }, options: object) => void trashed.push({ ...uri, options }) }
  },
  window: {
    showWarningMessage: async (_q: string, options: { modal: boolean }) => {
      assert.equal(options.modal, true);
      asked++;
      return answer;
    },
    showErrorMessage: async () => undefined,
    showTextDocument: async () => undefined,
    createWebviewPanel: () => ({
      reveal: () => undefined,
      onDidDispose: () => undefined,
      onDidChangeViewState: () => undefined,
      webview: {
        set html(_: string) {},
        onDidReceiveMessage: (f: (msg: object) => void) => (receive = f),
        postMessage: async (m: { type: string }) => void posted.push(m)
      }
    })
  }
};

fs.mkdirSync(path.join(root, "project"));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? fake : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openClaudeManager } = require("../ui/claudeManager") as typeof import("../ui/claudeManager");
Module._load = load;
openClaudeManager({} as never);

const send = async (msg: object) => {
  posted.length = 0;
  receive(msg);
  await new Promise((r) => setTimeout(r, 30));
};
const skill = path.join(root, "project", ".claude", "skills", "demo");
const id = "project:skills:on:demo";

test("create, then delete and disable only after a modal yes", async () => {
  await send({ type: "create", scope: "project", kind: "skills", name: "demo", description: "d" });
  assert.ok(fs.existsSync(path.join(skill, "SKILL.md")));
  const state = posted.find((m) => m.type === "state") as unknown as { data: { items: object[] } };
  assert.equal(state.data.items.length, 1);
  assert.equal("path" in state.data.items[0], false);

  answer = undefined;
  await send({ type: "delete", id });
  await send({ type: "toggle", id });
  assert.equal(asked, 2);
  assert.equal(trashed.length, 0);
  assert.ok(fs.existsSync(skill));

  answer = "Delete";
  await send({ type: "delete", id });
  assert.deepEqual(trashed, [{ fsPath: skill, options: { recursive: true, useTrash: true } }]);
});

test("an id that was not listed does nothing", async () => {
  answer = "Delete";
  trashed.length = 0;
  await send({ type: "delete", id: "project:skills:on:../../.." });
  assert.equal(trashed.length, 0);
});

test("an invalid save is reported and leaves the file as it was", async () => {
  await send({ type: "edit", id });
  const content = posted.find((m) => m.type === "content")!;
  answer = "Save";
  await send({ type: "save", id, version: content.version, text: "---\nname: demo\n" });
  assert.match(String(posted.find((m) => m.type === "error")?.message), /Not saved/);
  assert.equal(fs.readFileSync(path.join(skill, "SKILL.md"), "utf8"), content.text);
});

test("the page has a strict policy and never writes HTML from data", () => {
  const html = buildClaudeManagerHtml("abc");
  assert.match(html, /default-src 'none'; style-src 'nonce-abc'; script-src 'nonce-abc';/);
  assert.doesNotMatch(html, /innerHTML|insertAdjacentHTML|outerHTML =|document\.write/);
  const script = /<script nonce="abc">([\s\S]*)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new Function(script));
});

test("devtool.claude.folder selects the user folder shown", async () => {
  const chosen = path.join(root, "chosen");
  fs.mkdirSync(path.join(chosen, "commands"), { recursive: true });
  fs.writeFileSync(path.join(chosen, "commands", "from-setting.md"), "Do it.\n");
  settings["claude.folder"] = chosen;
  await send({ type: "refresh" });
  settings["claude.folder"] = "";
  const state = posted.find((m) => m.type === "state") as unknown as { data: { items: { id: string }[] } };
  assert.ok(state.data.items.some((i) => i.id === "user:commands:on:from-setting"));
});
