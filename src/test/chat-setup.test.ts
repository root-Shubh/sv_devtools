import { test } from "node:test";
import * as assert from "node:assert/strict";
import { safeArgs } from "../ai/agents";

const custom = { id: "mine", label: "Mine", command: process.execPath, env: { AGENT_FLAG: "own" } };
const settings: Record<string, unknown> = { "ai.customAgents": [custom], "ai.env": { SHARED_FLAG: "all" } };
let picks: string[] = [];
let answer: string | undefined;
let ranWith: Record<string, string> | undefined;

const fake = {
  ConfigurationTarget: { Global: 1 },
  workspace: {
    workspaceFolders: undefined,
    getConfiguration: () => ({
      get: (key: string, fallback: unknown) => settings[key] ?? fallback,
      update: async (key: string, value: unknown) => void (settings[key] = value)
    })
  },
  window: {
    showQuickPick: async (items: { id: string }[]) => items.find((i) => i.id === picks[0] && picks.shift()),
    showWarningMessage: async () => answer,
    showInformationMessage: async () => undefined,
    showErrorMessage: async (message: string) => assert.fail(message)
  }
};
const runner = {
  runCli: async (...args: unknown[]) => void (ranWith = args[6] as Record<string, string>)
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  if (request === "vscode") return fake;
  return request === "../ai/runCli" ? runner : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { configureAgents } = require("../ui/chatSetup") as typeof import("../ui/chatSetup");

test("Test runs the agent with the same environment as the chat", async () => {
  picks = ["mine", "test"];
  await configureAgents();
  assert.deepEqual(ranWith, { SHARED_FLAG: "all", AGENT_FLAG: "own" });
});

test("a custom agent is removed only after it is confirmed", async () => {
  picks = ["mine", "remove"];
  answer = undefined;
  await configureAgents();
  assert.deepEqual(settings["ai.customAgents"], [custom]);
  picks = ["mine", "remove"];
  answer = "Remove";
  await configureAgents();
  assert.deepEqual(settings["ai.customAgents"], []);
});

test("an argument that ends in a backslash is refused", () => {
  assert.throws(() => safeArgs(["--dir", "C:\\work\\"], "Arguments"), /cannot end in a backslash/);
  assert.deepEqual(safeArgs(["C:\\work"], "Arguments"), ["C:\\work"]);
});

test.after(() => void (Module._load = load));
