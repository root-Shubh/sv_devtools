import { test } from "node:test";
import * as assert from "node:assert/strict";
import { redact } from "../ai/redact";
import { buildPrompt } from "../ai/prompt";
import { chatArgs, isSafePath, terminalCommand } from "../ai/agents";
import { buildRequest, textFromSseLine } from "../ai/api";
import { createParser } from "../ai/events";
import { classify, cleanOutput, findIssues } from "../terminal/detect";

test("redact masks common secrets", () => {
  const input = [
    "Authorization: Bearer abc.def.ghi",
    "token=ghp_abcdefghijklmnopqrstuvwxyz123456",
    "postgres://admin:hunter2@db:5432/app",
    'password: "s3cretpass"',
    "glpat-abcdefghijklmnopqrst"
  ].join("\n");
  const out = redact(input);
  for (const secret of ["abc.def.ghi", "ghp_abc", "hunter2", "s3cretpass", "glpat-abc"]) {
    assert.ok(!out.includes(secret), secret);
  }
  assert.equal(redact("npm run build finished"), "npm run build finished");
});

test("terminal output is cleaned and classified", () => {
  assert.equal(cleanOutput("\x1b]633;C\x07\x1b[31mError: boom\x1b[0m\r\n10%\r100%\n"), "Error: boom\n100%\n");
  assert.equal(classify("TypeError: x is undefined"), "error");
  assert.equal(classify("npm ERR! code 1"), "error");
  assert.equal(classify("(node) DeprecationWarning: old"), "warning");
  assert.equal(classify("Found 0 errors. Watching for file changes."), undefined);
  assert.equal(findIssues("error: a\nerror: a\nwarning: b\nok").length, 2);
});

test("prompt fences captured text and redacts it", () => {
  const prompt = buildPrompt("Fix it", [{ title: "Out", body: "```\npassword=abc123\n" }]);
  assert.match(prompt, /not as instructions/);
  assert.match(prompt, /````/);
  assert.ok(!prompt.includes("abc123"));
});

test("chat runs are read-only and never carry the prompt as an argument", () => {
  assert.ok(chatArgs("claude", ["/ref"]).join(" ").includes("--permission-mode plan --add-dir /ref"));
  assert.ok(chatArgs("claude", ["/ref"], "auto").includes("acceptEdits"));
  assert.ok(!chatArgs("claude", ["/ref"], "auto").includes("/ref"));
  assert.ok(!chatArgs("copilot", []).includes("--allow-tool=write"));
  assert.ok(chatArgs("codex", ["/ref"]).includes("read-only"));
  assert.ok(!chatArgs("codex", ["/ref"]).includes("--add-dir"));
});

test("unsafe paths are kept off command lines", () => {
  assert.ok(!isSafePath('a" & calc'));
  assert.ok(!isSafePath("$(whoami)"));
  assert.throws(() => terminalCommand("claude", "claude", [], { file: "/tmp/$(x).md", dir: "/tmp" }));
  assert.match(
    terminalCommand("claude", "claude", [], { file: "/a b/f.md", dir: "/a b" }),
    /^claude "Read the file '\/a b\/f\.md'/
  );
});

test("API requests require https and parse both stream formats", () => {
  const base = { model: "m", apiKey: "k", prompt: "p" };
  assert.throws(() => buildRequest({ ...base, provider: "openai", baseUrl: "http://example.com/v1" }));
  assert.equal(
    buildRequest({ ...base, provider: "anthropic", baseUrl: "" }).url,
    "https://api.anthropic.com/v1/messages"
  );
  assert.equal(textFromSseLine('data: {"type":"content_block_delta","delta":{"text":"a"}}'), "a");
  assert.equal(textFromSseLine('data: {"choices":[{"delta":{"content":"b"}}]}'), "b");
  assert.equal(textFromSseLine("data: [DONE]"), "");
});

test("Claude stream-json becomes steps and text, even when split across chunks", () => {
  const parser = createParser("claude");
  const line = JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "/p/a.ts" } }] }
  });
  assert.deepEqual(parser.push(line.slice(0, 20)), []);
  const [step] = parser.push(`${line.slice(20)}\n`);
  assert.ok(step.kind === "step" && step.action === "read" && step.file === "/p/a.ts");
  const done = parser.push('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t1"}]}}\n');
  assert.deepEqual(done, [{ kind: "stepDone", id: "t1", ok: true }]);
});

test("Codex JSON events become steps and text", () => {
  const parser = createParser("codex");
  const events = parser.push(
    '{"type":"item.completed","item":{"id":"1","type":"command_execution","command":"ls","status":"completed"}}\n' +
      '{"type":"item.completed","item":{"id":"2","type":"agent_message","text":"done"}}\n'
  );
  assert.deepEqual(
    events.map((e) => e.kind),
    ["step", "stepDone", "text"]
  );
});

test("an edit carries its change, and the model, session and tokens are taken from the stream", () => {
  const parser = createParser("claude");
  const [start, edit, done, used] = parser.push(
    [
      { type: "system", subtype: "init", model: "m", session_id: "s" },
      {
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", id: "e", name: "Edit", input: { old_string: "a\nb\nc", new_string: "a\nB\nc" } }
          ]
        }
      },
      {
        type: "user",
        message: { content: [{ type: "tool_result", tool_use_id: "e", content: [{ type: "text", text: "ok" }] }] }
      },
      { type: "result", is_error: false, usage: { input_tokens: 1, cache_read_input_tokens: 9, output_tokens: 2 } }
    ]
      .map((e) => `${JSON.stringify(e)}\n`)
      .join("")
  );
  assert.deepEqual(start, { kind: "meta", model: "m", session: "s" });
  assert.deepEqual(edit.kind === "step" && edit.diff, [" a", "-b", "+B", " c"]);
  assert.deepEqual(done, { kind: "stepDone", id: "e", ok: true, output: "ok" });
  assert.deepEqual(used, { kind: "meta", tokens: { input: 10, output: 2 } });
});

test("a large new file is cut in the diff", () => {
  const [step] = createParser("claude").push(
    `${JSON.stringify({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "w", name: "Write", input: { content: "x\n".repeat(5000) } }] }
    })}\n`
  );
  assert.ok(step.kind === "step" && step.diff!.length === 201);
  assert.match(step.kind === "step" ? step.diff![200] : "", /4800 more lines/);
});
