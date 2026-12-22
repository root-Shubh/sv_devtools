import { test } from "node:test";
import * as assert from "node:assert/strict";
import { Traffic } from "../ai/traffic";

const traffic = () => new Traffic(() => "10:00:00");
const one = (event: object) => traffic().push("stdout", JSON.stringify(event) + "\n")[0];

test("chunks are joined into whole lines before they are read", () => {
  const t = traffic();
  assert.deepEqual(t.push("stdout", '{"type":"res'), []);
  const [done, ...more] = t.push("stdout", 'ult","result":"ok"}\n{"type":');
  assert.equal(done.kind, "result");
  assert.equal(done.summary, "ok");
  assert.equal(done.body, '{\n  "type": "result",\n  "result": "ok"\n}');
  assert.deepEqual(more, []);
  const [cut, exit] = t.push("exit", "exit code 1");
  assert.equal(cut.body, '{"type":');
  assert.equal(exit.error, true);
});

test("errors, retries, failed hooks, failed tools and stderr are marked", () => {
  const retry = one({ type: "system", subtype: "api_retry", attempt: 2, max_retries: 10, error: "overloaded" });
  assert.equal(retry.summary, "attempt 2 of 10 · overloaded");
  assert.equal(retry.error, true);
  assert.equal(one({ type: "system", subtype: "hook_response", hook_name: "Stop", exit_code: 1 }).error, true);
  assert.equal(one({ type: "system", subtype: "hook_response", hook_name: "Stop", exit_code: 0 }).error, false);
  const tool = one({ type: "user", message: { content: [{ type: "tool_result", is_error: true, content: "no" }] } });
  assert.deepEqual([tool.summary, tool.error], ["tool failed: no", true]);
  assert.equal(one({ type: "turn.failed", error: { message: "quota" } }).summary, "quota");
  assert.equal(traffic().push("stderr", "warn\n")[0].error, true);
  assert.equal(traffic().push("exit", "exit code 0")[0].error, false);
});

test("long lists at start-up are counted, and Copy still has them", () => {
  const tools = ["a", "b", "c", "d", "e", "f"];
  const init = one({ type: "system", subtype: "init", model: "m", tools, skills: ["x"] });
  assert.equal(init.summary, "m · 6 tools");
  assert.match(init.body, /6 items/);
  assert.match(init.full!, /"f"/);
});

test("other lines stay as text, and secrets are hidden everywhere", () => {
  const [plain] = traffic().push("stdout", "not { json\n");
  assert.deepEqual([plain.kind, plain.body, plain.error], ["stdout", "not { json", false]);
  const secret = one({ type: "result", result: "password=hunter22" });
  assert.doesNotMatch(secret.body + secret.summary, /hunter22/);
  assert.doesNotMatch(traffic().push("stdin", "token: abcdef123")[0].body, /abcdef123/);
  assert.equal(traffic().push("stdout", 'data: {"type":"message_stop"}\n')[0].kind, "message_stop");
});
