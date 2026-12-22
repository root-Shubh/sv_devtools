import { test } from "node:test";
import * as assert from "node:assert/strict";
import { fillArgs, joinArgs, parseCustomAgents, safeArgs, shellCommand, splitArgs } from "../ai/agents";
import { createParser } from "../ai/events";

test("custom agents are read from settings, with defaults", () => {
  const { agents, problems } = parseCustomAgents([
    { id: "aider", label: "Aider", command: "aider", args: ["--message-file", "{promptFile}"], prompt: "file" },
    { id: "local", command: "/opt/my tool/run" }
  ]);
  assert.deepEqual(problems, []);
  assert.equal(agents[0].prompt, "file");
  assert.deepEqual(
    [agents[1].label, agents[1].prompt, agents[1].output, agents[1].args],
    ["local", "stdin", "text", []]
  );
});

test("entries that cannot be used are skipped and explained", () => {
  const { agents, problems } = parseCustomAgents([
    { id: "claude", command: "x" },
    { id: "Bad Id", command: "x" },
    { id: "a", command: "" },
    { id: "b", command: "x & calc" },
    { id: "c", command: "x", prompt: "argument" },
    { id: "d", command: "x", args: ['a"b'] },
    { id: "e", command: "x", env: { "BAD NAME": "1" } },
    { id: "ok", command: "x" },
    { id: "ok", command: "y" }
  ]);
  assert.deepEqual(
    agents.map((a) => a.id),
    ["ok"]
  );
  assert.equal(problems.length, 8);
  assert.equal(parseCustomAgents("nope").problems.length, 1);
  assert.deepEqual(parseCustomAgents(undefined), { agents: [], problems: [] });
});

test("arguments are split and joined with quotes, and unsafe ones are refused", () => {
  assert.deepEqual(splitArgs("--model \"big model\" -v  'a b'"), ["--model", "big model", "-v", "a b"]);
  assert.deepEqual(splitArgs(joinArgs(["--x", "two words", ""])), ["--x", "two words", ""]);
  assert.deepEqual(safeArgs(["--ok", "a b"], "args"), ["--ok", "a b"]);
  assert.throws(() => safeArgs(["a&b"], "args"));
  assert.throws(() => safeArgs("a", "args"));
});

test("placeholders in arguments are filled, and a missing value is an error", () => {
  assert.deepEqual(fillArgs(["--f", "{promptFile}", "{workspace}"], { promptFile: "/s/p.md", workspace: "/w" }), [
    "--f",
    "/s/p.md",
    "/w"
  ]);
  assert.throws(() => fillArgs(["{promptFile}"], {}));
  assert.throws(() => fillArgs(["{workspace}"], { workspace: "/w&rm" }), /not safe/);
});

test("a command line quotes what needs it", () => {
  assert.equal(shellCommand("/opt/my tool/run", ["-p", "a b"]), '"/opt/my tool/run" -p "a b"');
  assert.throws(() => shellCommand("x", ["$(id)"]));
});

test("a plain text agent shows its output as it arrives", () => {
  const parser = createParser("text");
  assert.deepEqual(parser.push("hi"), [{ kind: "text", text: "hi" }]);
  assert.deepEqual(parser.end(), []);
});
