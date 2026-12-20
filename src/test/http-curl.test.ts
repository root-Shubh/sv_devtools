import { test } from "node:test";
import * as assert from "node:assert/strict";
import { parseCurl, tokenize } from "../http/curl";
import { generateCode } from "../http/codegen";
import { prepareRequest } from "../http/prepare";

test("tokenizer handles quotes, escapes and continuations", () => {
  assert.deepEqual(tokenize(`curl 'a b' "c \\"d\\"" e\\ f`), ["curl", "a b", 'c "d"', "e f"]);
  assert.deepEqual(tokenize("curl \\\n  -X POST \\\r\n  url"), ["curl", "-X", "POST", "url"]);
  assert.deepEqual(tokenize("$'line1\\nline2\\x41\\u0042'"), ["line1\nline2AB"]);
  assert.deepEqual(tokenize("''"), [""]);
});

test("simple GET", () => {
  const { request } = parseCurl("curl https://api.example.com/items?page=2&q=a%20b");
  assert.equal(request.method, "GET");
  assert.equal(request.url, "https://api.example.com/items");
  assert.deepEqual(request.query, [
    { key: "page", value: "2", enabled: true },
    { key: "q", value: "a b", enabled: true }
  ]);
  assert.equal(request.body.kind, "none");
  assert.equal(request.options.followRedirects, false);
});

test("POST with -H, -d JSON infers body and method", () => {
  const { request } = parseCurl(
    `curl 'https://x.test/api' -H 'Content-Type: application/json' -H "X-Id: 7" -d '{"a":1}'`
  );
  assert.equal(request.method, "POST");
  assert.deepEqual(request.body, { kind: "json", text: '{"a":1}' });
  assert.deepEqual(request.headers, [{ key: "X-Id", value: "7", enabled: true }]);
});

test("--data-raw keeps text verbatim, -X overrides the method", () => {
  const { request } = parseCurl(`curl -X PUT --data-raw '@not-a-file' https://x.test/`);
  assert.equal(request.method, "PUT");
  assert.deepEqual(request.body, { kind: "raw", text: "@not-a-file" });
});

test("form-urlencoded data becomes form fields", () => {
  const { request } = parseCurl(`curl https://x.test/login -d 'user=ann&pass=a%26b+c'`);
  assert.equal(request.body.kind, "form");
  if (request.body.kind === "form") {
    assert.deepEqual(
      request.body.fields.map((f) => [f.key, f.value]),
      [
        ["user", "ann"],
        ["pass", "a&b c"]
      ]
    );
  }
  assert.equal(request.method, "POST");
});

test("multiple -d are joined and --data-urlencode encodes", () => {
  const { request } = parseCurl(`curl https://x.test -d a=1 -d b=2 --data-urlencode 'c=x y'`);
  assert.equal(request.body.kind, "form");
  if (request.body.kind === "form")
    assert.deepEqual(
      request.body.fields.map((f) => f.key + "=" + f.value),
      ["a=1", "b=2", "c=x y"]
    );
});

test("-u becomes basic auth", () => {
  assert.deepEqual(parseCurl("curl -u ann:s3cret:x https://x.test").request.auth, {
    kind: "basic",
    username: "ann",
    password: "s3cret:x"
  });
  assert.deepEqual(parseCurl("curl --user bob https://x.test").request.auth, {
    kind: "basic",
    username: "bob",
    password: ""
  });
});

test("-F builds multipart with files", () => {
  const { request } = parseCurl(
    `curl https://x.test/up -F 'name=Ann' -F 'file=@/tmp/a.png;type=image/png' -F "note=hi"`
  );
  assert.equal(request.method, "POST");
  assert.deepEqual(request.body, {
    kind: "multipart",
    fields: [
      { key: "name", value: "Ann", enabled: true, file: false },
      { key: "file", value: "/tmp/a.png", enabled: true, file: true },
      { key: "note", value: "hi", enabled: true, file: false }
    ]
  });
});

test("-k -L --compressed and combined short flags", () => {
  const a = parseCurl("curl -sSLk --compressed https://x.test").request;
  assert.equal(a.options.insecureTls, true);
  assert.equal(a.options.followRedirects, true);
  const b = parseCurl("curl --insecure --location https://x.test").request;
  assert.equal(b.options.insecureTls, true);
  assert.equal(b.options.followRedirects, true);
});

test("attached short values and --opt=value forms", () => {
  const { request } = parseCurl(`curl -XPATCH -H'Accept: text/plain' --header=ignored https://x.test`);
  assert.equal(request.method, "PATCH");
  assert.equal(request.headers[0].key, "Accept");
});

test("browser style command with $'...' body and HTTP/2 pseudo headers", () => {
  const cmd = String.raw`curl 'https://x.test/graphql' \
  -H ':authority: x.test' \
  -H 'content-type: application/json' \
  -H 'cookie: a=1; b=2' \
  --data-raw $'{"query":"{ me { id } }","note":"it\'s"}' \
  --compressed`;
  const { request } = parseCurl(cmd);
  assert.equal(request.method, "POST");
  assert.equal(request.body.kind, "json");
  if (request.body.kind === "json") assert.equal(JSON.parse(request.body.text).note, "it's");
  assert.ok(!request.headers.some((h) => h.key.startsWith(":")));
  assert.equal(request.headers.find((h) => h.key === "cookie")?.value, "a=1; b=2");
});

test("-G moves data into the query, -I makes a HEAD, -A -e -b -m", () => {
  const g = parseCurl(`curl -G https://x.test/s -d q=hello -d n=2`).request;
  assert.equal(g.method, "GET");
  assert.deepEqual(
    g.query.map((q) => q.key + "=" + q.value),
    ["q=hello", "n=2"]
  );
  const h = parseCurl(`curl -I -A 'agent/1' -e https://ref.test -b 'sid=9' -m 5 https://x.test`).request;
  assert.equal(h.method, "HEAD");
  assert.equal(h.options.timeoutMs, 5000);
  assert.deepEqual(
    h.headers.map((x) => x.key),
    ["User-Agent", "Referer", "Cookie"]
  );
});

test("--data-binary @file becomes a file body; --json sets JSON", () => {
  assert.deepEqual(parseCurl(`curl --data-binary @/tmp/x.bin https://x.test`).request.body, {
    kind: "file",
    path: "/tmp/x.bin"
  });
  const j = parseCurl(`curl --json '{"a":1}' https://x.test`).request;
  assert.equal(j.body.kind, "json");
});

test("missing scheme, leading prompt and curl.exe, unknown options", () => {
  const r = parseCurl("$ curl.exe --weird-flag localhost:8080/api");
  assert.equal(r.request.url, "http://localhost:8080/api");
  assert.ok(r.warnings.some((w) => /weird-flag/.test(w)));
  assert.equal(parseCurl("curl").request.url, "");
});

test("skipped options with values do not become the URL", () => {
  const { request } = parseCurl("curl -o out.txt --connect-timeout 5 --retry 3 https://x.test/a");
  assert.equal(request.url, "https://x.test/a");
});

test("round trip: generated cURL parses back to the same request", () => {
  const first = parseCurl(
    `curl -X POST 'https://x.test/a?b=1' -H 'X-A: 1' -d '{"k":"v"}' -H 'Content-Type: application/json' -L`
  ).request;
  const code = generateCode("curl", prepareRequest(first));
  const second = parseCurl(code).request;
  assert.equal(second.method, "POST");
  assert.equal(second.url, first.url);
  assert.deepEqual(second.query, first.query);
  assert.deepEqual(second.body, first.body);
  assert.equal(second.options.followRedirects, true);
});
