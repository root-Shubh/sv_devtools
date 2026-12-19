import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  HISTORY_LIMIT,
  isSensitiveHeader,
  MASK,
  pushHistory,
  redactHeaders,
  redactUrl,
  sanitizeForHistory,
  sanitizeRequest,
  toHistoryEntry
} from "../http/redact";
import { emptyRequest } from "../http/types";

test("sensitive header names", () => {
  for (const n of [
    "Authorization",
    "authorization",
    "Cookie",
    "Set-Cookie",
    "X-API-Key",
    "Proxy-Authorization",
    "X-Auth-Token",
    "X-Client-Secret",
    "api-key",
    "X-Password"
  ]) {
    assert.equal(isSensitiveHeader(n), true, n);
  }
  for (const n of ["Content-Type", "Accept", "User-Agent", "X-Request-Id"])
    assert.equal(isSensitiveHeader(n), false, n);
});

test("redactHeaders masks values only for sensitive names", () => {
  assert.deepEqual(
    redactHeaders([
      ["Authorization", "Bearer abc"],
      ["Accept", "*/*"],
      ["Set-Cookie", "sid=1"]
    ]),
    [
      ["Authorization", MASK],
      ["Accept", "*/*"],
      ["Set-Cookie", MASK]
    ]
  );
});

test("redactUrl hides URL passwords and sensitive query values but keeps variables", () => {
  assert.equal(redactUrl("https://ann:hunter2@x.test/a"), `https://ann:${MASK}@x.test/a`);
  assert.equal(redactUrl("https://x.test/a?api_key=abc123&page=2"), `https://x.test/a?api_key=${MASK}&page=2`);
  assert.equal(redactUrl("https://x.test/a?token={{tok}}"), "https://x.test/a?token={{tok}}");
});

test("history never contains literal credentials", () => {
  const spec = emptyRequest();
  spec.url = "https://x.test/a?access_token=zzz999";
  spec.headers = [
    { key: "Authorization", value: "Bearer ghp_abcdefghijklmnopqrstuvwxyz123456", enabled: true },
    { key: "X-Trace", value: "t1", enabled: true },
    { key: "Cookie", value: "sid=abc", enabled: true }
  ];
  spec.auth = { kind: "basic", username: "ann", password: "hunter2" };
  spec.body = { kind: "json", text: '{"password":"s3cretpass","name":"Ann"}' };
  const clean = sanitizeForHistory(spec);
  const dump = JSON.stringify(clean);
  for (const secret of ["zzz999", "ghp_abc", "sid=abc", "hunter2", "s3cretpass"])
    assert.ok(!dump.includes(secret), secret);
  assert.ok(dump.includes("t1"));
  assert.ok(dump.includes("Ann"));
});

test("variable references survive sanitising, literals do not", () => {
  const spec = emptyRequest();
  spec.auth = { kind: "bearer", token: "{{token}}" };
  spec.headers = [{ key: "X-API-Key", value: "literal-key", enabled: true }];
  const { request, removed } = sanitizeRequest(spec, "");
  assert.deepEqual(request.auth, { kind: "bearer", token: "{{token}}" });
  assert.equal(request.headers[0].value, "");
  assert.equal(removed, 1);
});

test("history entry keeps status and timing but no body or headers of the response", () => {
  const spec = emptyRequest();
  spec.url = "https://x.test/";
  const e = toHistoryEntry("id1", 1000, spec, { status: 200, statusText: "OK", ms: 12, bytes: 5 }, "dev");
  assert.equal(e.status, 200);
  assert.equal(e.ms, 12);
  assert.equal(e.env, "dev");
  assert.ok(!("body" in e));
});

test("history is capped at 50, newest first", () => {
  let list: ReturnType<typeof toHistoryEntry>[] = [];
  for (let i = 0; i < 70; i++) list = pushHistory(list, toHistoryEntry(String(i), i, emptyRequest(), {}));
  assert.equal(list.length, HISTORY_LIMIT);
  assert.equal(list[0].id, "69");
  assert.equal(list[49].id, "20");
});
