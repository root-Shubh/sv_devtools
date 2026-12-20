import { test } from "node:test";
import * as assert from "node:assert/strict";
import { blockToSpec, findBlockAtLine, parseRequestFile } from "../http/requestFile";

const FILE = [
  "@host = https://api.test",
  "",
  "### List users",
  "# a comment",
  "GET {{host}}/users?active=true HTTP/1.1",
  "Accept: application/json",
  "",
  "### Create",
  "POST {{host}}/users",
  "Content-Type: application/json",
  "Authorization: Bearer {{token}}",
  "",
  "{",
  '  "name": "Ann"',
  "}",
  "",
  "###",
  "DELETE {{host}}/users/1",
  "",
  "### Form",
  "POST {{host}}/login",
  "Content-Type: application/x-www-form-urlencoded",
  "",
  "user=ann&pass=a%26b",
  "",
  "### Paged",
  "GET {{host}}/items",
  "  ?page=2",
  "  &size=10",
  "",
  "### From file",
  "POST {{host}}/upload",
  "",
  "< ./payload.json"
].join("\n");

test("splits requests at ### and reads file variables", () => {
  const p = parseRequestFile(FILE);
  assert.deepEqual(p.variables, { host: "https://api.test" });
  assert.deepEqual(
    p.blocks.map((b) => b.method + " " + b.url.replace("{{host}}", "")),
    [
      "GET /users?active=true",
      "POST /users",
      "DELETE /users/1",
      "POST /login",
      "GET /items?page=2&size=10",
      "POST /upload"
    ]
  );
  assert.equal(p.blocks[0].name, "List users");
});

test("CRLF input gives the same result", () => {
  const a = parseRequestFile(FILE);
  const b = parseRequestFile(FILE.replace(/\n/g, "\r\n"));
  assert.deepEqual(
    b.blocks.map((x) => [x.method, x.url, x.body]),
    a.blocks.map((x) => [x.method, x.url, x.body])
  );
});

test("headers and bodies", () => {
  const p = parseRequestFile(FILE);
  assert.deepEqual(p.blocks[1].headers, [
    { key: "Content-Type", value: "application/json" },
    { key: "Authorization", value: "Bearer {{token}}" }
  ]);
  assert.equal(p.blocks[1].body, '{\n  "name": "Ann"\n}');
  const spec = blockToSpec(p.blocks[1]);
  assert.equal(spec.body.kind, "json");
  assert.equal(spec.headers.length, 1); // Content-Type is implied by the JSON body
});

test("query continuation lines and URL splitting", () => {
  const spec = blockToSpec(parseRequestFile(FILE).blocks[4]);
  assert.equal(spec.url, "{{host}}/items");
  assert.deepEqual(
    spec.query.map((q) => q.key + "=" + q.value),
    ["page=2", "size=10"]
  );
});

test("form body and file body", () => {
  const p = parseRequestFile(FILE);
  const form = blockToSpec(p.blocks[3]);
  assert.equal(form.body.kind, "form");
  if (form.body.kind === "form")
    assert.deepEqual(
      form.body.fields.map((f) => [f.key, f.value]),
      [
        ["user", "ann"],
        ["pass", "a&b"]
      ]
    );
  assert.deepEqual(blockToSpec(p.blocks[5]).body, { kind: "file", path: "./payload.json" });
});

test("findBlockAtLine picks the block under the cursor, else the next one", () => {
  const p = parseRequestFile(FILE);
  const lines = FILE.split("\n");
  const at = (text: string): number => lines.findIndex((l) => l === text);
  assert.equal(findBlockAtLine(p.blocks, at("Accept: application/json"))?.method, "GET");
  assert.equal(findBlockAtLine(p.blocks, at("Authorization: Bearer {{token}}"))?.method, "POST");
  assert.equal(findBlockAtLine(p.blocks, 0)?.url, "{{host}}/users?active=true");
});

test("a bare URL line is a GET; text without a request gives no block", () => {
  assert.equal(parseRequestFile("https://x.test/a").blocks[0].method, "GET");
  assert.equal(parseRequestFile("# only comments\n\n").blocks.length, 0);
  assert.equal(parseRequestFile("").blocks.length, 0);
});
