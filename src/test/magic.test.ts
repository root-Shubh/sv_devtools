import { test } from "node:test";
import * as assert from "node:assert/strict";
import { detect, suggestTools } from "../workbench/detect";
import { magicDecode, MAX_DEPTH, isPrintable } from "../workbench/magic";
import { TRANSFORMS, runTransform, findTransform } from "../workbench/transforms";
import { runToolbox } from "../workbench/views";
import { isToolQuery } from "../workbench/registry";

const b64 = (s: string): string => Buffer.from(s, "utf8").toString("base64");
const top = (text: string): string | undefined => detect(text)[0]?.toolId;
const ids = (text: string): string[] => detect(text).map((c) => c.toolId);

const jwt = (payload: object): string =>
  [
    Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "c2lnbmF0dXJl"
  ].join(".");

test("detect recognises the common shapes with the right tool first", () => {
  const cases: [string, string][] = [
    ['{"a":1,"b":[1,2]}', "json-format"],
    ["[1, 2, 3]", "json-format"],
    [jwt({ sub: "1", exp: 1893456000 }), "jwt-decode"],
    ["Bearer " + jwt({ sub: "1" }), "jwt-decode"],
    ["1700000000", "timestamp"],
    ["1700000000123", "timestamp"],
    ["2026-11-14T10:30:00Z", "timestamp"],
    ["2026-11-14", "timestamp"],
    ["123e4567-e89b-12d3-a456-426614174000", "id-inspect"],
    ["01ARZ3NDEKTSV4RRFFQ69G5FAV", "id-inspect"],
    ["0 9 * * 1-5", "cron"],
    ["*/15 * * * *", "cron"],
    ["#1f6feb", "color-convert"],
    ["rgb(31, 111, 235)", "color-convert"],
    ["hsl(215, 80%, 52%)", "color-convert"],
    ["SELECT id, name FROM users WHERE id = 1", "sql-format"],
    ['<?xml version="1.0"?><a><b/></a>', "xml-format"],
    ["a,b,c\n1,2,3\n4,5,6", "csv-to-json"],
    ["name: web\nport: 80\ntags:\n  - a\n  - b", "yaml-to-json"],
    ["curl -X POST https://example.com/api -H 'A: b' -d '{}'", "curl-parse"],
    ["v1.4.2", "semver-inspect"],
    ["1.2.3-beta.1+build.5", "semver-inspect"],
    ["192.168.1.10", "ip-inspect"],
    ["10.0.0.0/8", "ip-inspect"],
    ["2001:db8::1", "ip-inspect"],
    ["::1", "ip-inspect"],
    ["a@example.com, b@example.org", "email-list"],
    ["a=1&b=two&c=%20x", "query-to-json"],
    ["https://example.com/p?a=1&b=2", "query-to-json"]
  ];
  for (const [text, tool] of cases) assert.equal(top(text), tool, `${text} -> ${top(text)}`);
});

test("detect handles encodings, including double Base64 and base64url", () => {
  const plain = b64("Hello, this is some readable text.");
  assert.equal(top(plain), "base64-decode");
  assert.match(detect(plain)[0].reason, /Base64/);
  const twice = b64(plain);
  const c = detect(twice);
  assert.ok(c.some((x) => x.toolId === "base64-decode" && /double/.test(x.reason)));
  assert.equal(c[0].toolId, "magic");
  const url = Buffer.from("subjects?_d=1&x=ab>>", "utf8").toString("base64url");
  assert.ok(ids(url).includes("base64-decode"));
  assert.equal(top("hello%20world%21%3F"), "url-decode");
  assert.equal(top("48656c6c6f20776f726c64"), "hex-decode");
  assert.equal(top("48 65 6c 6c 6f 20 77 6f"), "hex-decode");
  assert.ok(ids("caf\\u00e9 \\u2713").includes("unicode-decode"));
  assert.ok(ids("a &amp; b &lt; c").includes("html-decode"));
});

test("detect reports a regex literal with the pattern in the second input", () => {
  const c = detect("/^\\d{3}-\\w+$/gi")[0];
  assert.equal(c.toolId, "regex-test");
  assert.equal(c.input, "");
  assert.equal(c.extra, "^\\d{3}-\\w+$");
  assert.ok(!ids("/usr/bin/").includes("regex-test"));
});

test("detect stays quiet on ordinary text and junk", () => {
  assert.deepEqual(detect(""), []);
  assert.deepEqual(detect("   \n  "), []);
  assert.deepEqual(detect("hello there, how are you"), []);
  assert.ok(!ids("12345678").includes("base64-decode"));
  assert.ok(!ids("YWJj==").includes("query-to-json"));
});

test("broken JSON still points at the JSON tool with lower confidence", () => {
  const c = detect('{"a": 1,')[0];
  assert.equal(c.toolId, "json-format");
  assert.ok(c.confidence < 0.7);
});

test("every candidate maps to a real Toolbox tool, ranked and capped", () => {
  const samples = ['{"a":1}', jwt({ a: 1 }), "1700000000", b64(b64("x y z hello world")), "a=1&b=2", "10.0.0.1"];
  for (const s of samples) {
    const list = suggestTools(s);
    assert.ok(list.length <= 6);
    for (const c of list) assert.ok(findTransform(c.toolId), c.toolId);
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].confidence >= list[i].confidence);
    for (const c of list) assert.ok(c.confidence > 0 && c.confidence <= 1);
  }
});

test("detect is fast on 100 kB", () => {
  const samples = [
    "x".repeat(100_000),
    JSON.stringify({ a: "y".repeat(100_000) }),
    b64("z".repeat(75_000)),
    "a,b\n".repeat(25_000),
    "key: value\n".repeat(9_000),
    "%41".repeat(33_000)
  ];
  for (const s of samples) {
    detect(s); // warm up
    const t0 = performance.now();
    detect(s);
    const ms = performance.now() - t0;
    assert.ok(ms < 100, `took ${ms} ms`); // generous bound for slow CI machines; typical runs are a few ms
  }
});

test("magic decodes layers and explains each step", () => {
  const json = '{"user":"ann","ok":true}';
  const layered = b64(encodeURIComponent(json));
  const r = magicDecode(layered);
  assert.deepEqual(
    r.steps.map((s) => s.op),
    ["Base64 decode", "URL decode"]
  );
  assert.equal(r.final, json);
  assert.equal(r.finalKind, "json");
  assert.deepEqual(
    r.steps.map((s) => s.toolId),
    ["base64-decode", "url-decode"]
  );
});

test("magic decodes a JWT to its payload and stops at JSON", () => {
  const r = magicDecode(jwt({ sub: "42" }));
  assert.equal(r.steps[0].toolId, "jwt-payload");
  assert.equal(r.finalKind, "json");
});

test("magic is depth limited and says so", () => {
  let text = "payload that is not json: hello";
  for (let i = 0; i < 8; i++) text = b64(text);
  const r = magicDecode(text);
  assert.equal(r.steps.length, MAX_DEPTH);
  assert.equal(r.stopped, "depth");
  assert.equal(magicDecode(text, 2).steps.length, 2);
  assert.equal(magicDecode(text, 99).steps.length, MAX_DEPTH);
});

test("magic stops on binary output and never loops", () => {
  const binary = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253, 254, 255, 9, 8]).toString("base64");
  const r = magicDecode(binary);
  assert.equal(r.steps.length, 0);
  assert.equal(r.stopped, "binary");
  assert.equal(r.final, binary);
  const plain = magicDecode("just some words");
  assert.equal(plain.stopped, "nothing");
  assert.equal(plain.steps.length, 0);
  // A text that decodes to itself cannot repeat forever.
  const same = magicDecode("100%25"); // decodes to 100%, which has no more layers
  assert.equal(same.steps.length, 1);
  assert.equal(same.final, "100%");
});

test("printable text check", () => {
  assert.equal(isPrintable("tab\tand\nnewline"), true);
  assert.equal(isPrintable("bell\u0007"), false);
  assert.equal(isPrintable("bad \ufffd"), false);
  assert.equal(isPrintable(""), false);
});

test("the Magic tool returns the decoded text and a step view", () => {
  const input = b64(encodeURIComponent('{"a":1}'));
  const r = runToolbox("magic", input);
  assert.ok(r.ok);
  if (r.ok && r.view?.kind === "magic") {
    assert.equal(r.text, '{"a":1}');
    assert.equal(r.view.chain, "Base64 decode > URL decode > JSON");
    assert.equal(r.view.steps.length, 2);
    assert.equal(r.view.steps[0].input, input);
    assert.equal(r.view.steps[1].toolLabel, "URL decode");
  } else assert.fail("no magic view");
  const none = runToolbox("magic", "hello world");
  assert.ok(none.ok && none.text === "hello world");
});

test("isToolQuery tells tool searches from pasted data", () => {
  const tools = TRANSFORMS.map((t) => ({ id: t.id, label: t.label, group: t.group }));
  assert.equal(isToolQuery("json", tools), true);
  assert.equal(isToolQuery("base64", tools), true);
  assert.equal(isToolQuery("", tools), true);
  assert.equal(isToolQuery("a=1&b=2", tools), false);
  assert.equal(isToolQuery("x".repeat(60), tools), false);
});

// ---- The extra transforms ----

const run = (id: string, input: string): string => {
  const r = runTransform(id, input);
  assert.ok(r.ok, `${id}: ${r.ok ? "" : r.message}`);
  return r.ok ? r.text : "";
};

test("JWT payload prints the claims only", () => {
  assert.deepEqual(JSON.parse(run("jwt-payload", jwt({ sub: "9", n: 1 }))), { sub: "9", n: 1 });
  assert.equal(runTransform("jwt-payload", "nope").ok, false);
});

test("query string to JSON decodes, repeats and plus signs", () => {
  assert.deepEqual(JSON.parse(run("query-to-json", "?a=1&b=hello+world&c=%C3%A9&a=2&d[]=x&e")), {
    a: ["1", "2"],
    b: "hello world",
    c: "é",
    d: ["x"],
    e: ""
  });
  assert.deepEqual(JSON.parse(run("query-to-json", "https://x.test/p?k=v#frag")), { k: "v" });
  assert.equal(runTransform("query-to-json", "a=%E0%A4%A").ok, false);
  assert.equal(runTransform("query-to-json", "https://x.test/p").ok, false);
  // A key named like an object prototype member stays an ordinary key.
  assert.equal(JSON.parse(run("query-to-json", "__proto__=1")).__proto__, "1");
});

test("epoch to ISO handles seconds, milliseconds and several lines", () => {
  assert.equal(run("epoch-to-iso", "1700000000\n1700000000123"), "2023-11-14T22:13:20.000Z\n2023-11-14T22:13:20.123Z");
  assert.equal(runTransform("epoch-to-iso", "abc").ok, false);
});

test("UUID and ULID inspector", () => {
  assert.match(run("id-inspect", "123e4567-e89b-42d3-a456-426614174000"), /Version: 4/);
  assert.match(run("id-inspect", "018f3b9a-7c2e-7000-8000-000000000000"), /Version: 7\nVariant: RFC.*\nCreated: 2024-/);
  assert.match(
    run("id-inspect", "c232ab00-9414-11ec-b3c8-9f6bdeced846"),
    /Version: 1\nVariant: RFC.*\nCreated: 2022-02-22/
  );
  assert.match(run("id-inspect", "00000000-0000-0000-0000-000000000000"), /Nil/);
  assert.match(run("id-inspect", "01ARZ3NDEKTSV4RRFFQ69G5FAV"), /ULID\nCreated: 2016-07-30/);
  assert.equal(runTransform("id-inspect", "hello").ok, false);
});

test("colour converter reads hex, rgb and hsl", () => {
  assert.equal(run("color-convert", "#1f6feb"), "HEX: #1f6feb\nRGB: rgb(31, 111, 235)\nHSL: hsl(216, 84%, 52%)");
  assert.match(run("color-convert", "rgb(255, 0, 0)"), /HEX: #ff0000/);
  assert.match(run("color-convert", "hsl(120, 100%, 50%)"), /HEX: #00ff00/);
  assert.match(run("color-convert", "#f00"), /HEX: #ff0000/);
  assert.match(run("color-convert", "#ff000080"), /Alpha: 0.5/);
  assert.equal(runTransform("color-convert", "blue-ish").ok, false);
});

test("YAML subset converts to JSON", () => {
  const yaml = [
    "# config",
    "name: web",
    "port: 8080",
    "debug: true",
    "empty:",
    "tags:",
    "  - a",
    "  - 'b c'",
    "servers:",
    "  - host: h1",
    "    port: 1",
    "  - host: h2",
    "limits:",
    "  cpu: 2.5",
    '  note: "x: y"',
    "inline: [1, 2, three]"
  ].join("\n");
  assert.deepEqual(JSON.parse(run("yaml-to-json", yaml)), {
    name: "web",
    port: 8080,
    debug: true,
    empty: null,
    tags: ["a", "b c"],
    servers: [{ host: "h1", port: 1 }, { host: "h2" }],
    limits: { cpu: 2.5, note: "x: y" },
    inline: [1, 2, "three"]
  });
  assert.equal(runTransform("yaml-to-json", "a: |\n  text").ok, false);
  assert.equal(runTransform("yaml-to-json", "a: &x 1").ok, false);
  assert.equal(runTransform("yaml-to-json", "a:\n\tb: 1").ok, false);
});

test("cURL reader finds method, url, headers and body", () => {
  const out = JSON.parse(
    run(
      "curl-parse",
      "curl -X PUT 'https://api.test/v1/x?y=1' \\\n  -H \"Content-Type: application/json\" -u bob:secret -d '{\"a\":1}' -s"
    )
  );
  assert.equal(out.method, "PUT");
  assert.equal(out.url, "https://api.test/v1/x?y=1");
  assert.deepEqual(out.headers, { "Content-Type": "application/json" });
  assert.deepEqual(out.body, { a: 1 });
  assert.equal(out.basicAuthUser, "bob");
  assert.ok(!JSON.stringify(out).includes("secret"));
  assert.equal(JSON.parse(run("curl-parse", "curl https://a.test -d x=1")).method, "POST");
  assert.equal(runTransform("curl-parse", "wget x").ok, false);
});

test("semver, IP and email tools", () => {
  assert.match(run("semver-inspect", "^1.4.2"), /Next minor: 1\.5\.0/);
  assert.match(run("semver-inspect", "2.0.0-beta.1+b7"), /Pre-release: beta\.1\nBuild: b7/);
  assert.equal(runTransform("semver-inspect", "1.2").ok, false);
  const net = run("ip-inspect", "192.168.1.130/26");
  assert.match(net, /Network: 192\.168\.1\.128\/26/);
  assert.match(net, /Broadcast: 192\.168\.1\.191/);
  assert.match(net, /Usable hosts: 62/);
  assert.match(run("ip-inspect", "10.1.2.3"), /Private/);
  assert.match(run("ip-inspect", "2001:db8::1"), /Expanded: 2001:0db8:0000:0000:0000:0000:0000:0001/);
  assert.match(run("ip-inspect", "::1"), /Loopback/);
  assert.equal(runTransform("ip-inspect", "300.1.1.1").ok, false);
  const mail = run("email-list", "a@Example.com; b@x.org, a@example.com bad@");
  assert.match(mail, /4 entries: 2 unique valid, 1 duplicates, 1 invalid/);
});

test("every transform id is unique and Magic tools are registered", () => {
  const seen = new Set<string>();
  for (const t of TRANSFORMS) {
    assert.ok(!seen.has(t.id), `duplicate ${t.id}`);
    seen.add(t.id);
  }
  for (const id of ["magic", "recipe", "jwt-payload", "query-to-json", "epoch-to-iso", "id-inspect"])
    assert.ok(seen.has(id), id);
});
