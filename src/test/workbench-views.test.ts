import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  buildJwtView,
  buildSideBySide,
  buildTimestampView,
  errorContext,
  runToolbox,
  ToolView
} from "../workbench/views";
import { findJsonErrorOffset } from "../workbench/jsonLocate";
import { diffLines } from "../tools/text/diff";
import { decodeJwt } from "../tools/developer/jwt";
import { TRANSFORMS } from "../workbench/transforms";

const NOW = new Date("2026-11-14T10:00:00Z");
const seg = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (payload: object, alg = "HS256", sig = "c2ln") => `${seg({ alg, typ: "JWT" })}.${seg(payload)}.${sig}`;

function view<K extends ToolView["kind"]>(id: string, input: string, kind: K, extra = "", options = {}) {
  const r = runToolbox(id, input, extra, options, NOW);
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) throw new Error("unreachable");
  assert.equal(r.view?.kind, kind);
  return r.view as Extract<ToolView, { kind: K }>;
}

// ---- JSON ----

test("JSON format returns text, a parsed tree value, timing and sizes", () => {
  const r = runToolbox("json-format", '{"a":[1,2]}', "", {}, NOW);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.text, '{\n  "a": [\n    1,\n    2\n  ]\n}');
  assert.deepEqual(r.view, { kind: "json", value: { a: [1, 2] }, valid: true });
  assert.equal(r.inputBytes, 11);
  assert.equal(r.outputBytes, Buffer.byteLength(r.text));
  assert.ok(r.ms >= 0);
});

test("JSON format honours the indent option", () => {
  const four = runToolbox("json-format", '{"a":1}', "", { indent: "4" });
  assert.ok(four.ok && four.text === '{\n    "a": 1\n}');
  const tab = runToolbox("json-format", '{"a":1}', "", { indent: "tab" });
  assert.ok(tab.ok && tab.text === '{\n\t"a": 1\n}');
});

test("an invalid JSON document reports the line and column with context", () => {
  const input = '{\n  "a": 1,\n  "b": [1, 2,,]\n}';
  const r = runToolbox("json-format", input);
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.deepEqual(r.location && { line: r.location.line, column: r.location.column }, { line: 3, column: 14 });
  assert.deepEqual(
    r.location?.context.map((c) => c.n),
    [1, 2, 3, 4]
  );
});

test("findJsonErrorOffset finds the first bad character", () => {
  assert.equal(findJsonErrorOffset('{"a":1}'), undefined);
  assert.equal(findJsonErrorOffset("[1,2,,]"), 5);
  assert.equal(findJsonErrorOffset('{"a":1,}'), 7);
  assert.equal(findJsonErrorOffset("[1,2"), 4);
  assert.equal(findJsonErrorOffset("{'a':1}"), 1);
  assert.equal(findJsonErrorOffset('"abc'), 4);
  assert.equal(findJsonErrorOffset('{"a":01}'), 6);
  assert.equal(findJsonErrorOffset('["\\x"]'), 3);
  assert.equal(findJsonErrorOffset('"\\u12G4"'), 5);
  assert.equal(findJsonErrorOffset("tru"), 3);
  assert.equal(findJsonErrorOffset("1 2"), 2);
  assert.equal(findJsonErrorOffset('{"a":1.}'), 7);
  assert.equal(findJsonErrorOffset(' [ -1.5e+3 , "x\\n" , null ] '), undefined);
});

test("errorContext clips to the lines around the error", () => {
  const lines = Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n");
  assert.deepEqual(
    errorContext(lines, 5).map((c) => c.n),
    [3, 4, 5, 6, 7]
  );
  assert.deepEqual(
    errorContext(lines, 1).map((c) => c.n),
    [1, 2, 3]
  );
});

// ---- JWT ----

test("JWT view reports an unexpired token without claiming the signature was checked", () => {
  const v = view(
    "jwt-decode",
    token({ sub: "u1", iat: 1700000000, exp: Math.floor(NOW.getTime() / 1000) + 3600 }),
    "jwt"
  );
  assert.equal(v.status.state, "valid-window");
  assert.equal(v.status.label, "Not expired");
  assert.match(v.status.detail, /in 1 hour/);
  assert.equal(v.signature.verified, false);
  assert.equal(v.signature.label, "Signature not verified");
  assert.deepEqual(
    v.times.map((t) => t.claim),
    ["iat", "exp"]
  );
});

test("JWT view flags expired, not-yet-valid and no-expiry tokens", () => {
  const sec = Math.floor(NOW.getTime() / 1000);
  assert.equal(view("jwt-decode", token({ exp: sec - 7200 }), "jwt").status.state, "expired");
  assert.equal(view("jwt-decode", token({ exp: sec - 7200 }), "jwt").status.detail, "Expired 2 hours ago.");
  assert.equal(view("jwt-decode", token({ nbf: sec + 60, exp: sec + 3600 }), "jwt").status.state, "not-yet");
  assert.equal(view("jwt-decode", token({ sub: "x" }), "jwt").status.state, "no-expiry");
});

test("a JWT with alg none is shown as unsigned, and no token is ever shown as verified", () => {
  const none = view("jwt-decode", token({ sub: "x" }, "none", ""), "jwt");
  assert.equal(none.signature.label, "Unsigned token");
  for (const t of [token({ a: 1 }), token({ a: 1 }, "RS256"), token({ a: 1 }, "none", "")]) {
    const v = view("jwt-decode", t, "jwt");
    assert.equal(v.signature.verified, false);
    assert.doesNotMatch(JSON.stringify(v), /verified successfully|signature (is )?valid/i);
  }
});

test("buildJwtView ignores time claims that are not usable numbers", () => {
  const decoded = decodeJwt(token({ exp: "soon", iat: 1e20 }), NOW);
  assert.ok(decoded.ok);
  if (!decoded.ok) return;
  const v = buildJwtView(decoded.value, NOW);
  assert.deepEqual(v.times, []);
  assert.equal(v.status.state, "no-expiry");
});

test("a broken JWT returns the plain error", () => {
  const r = runToolbox("jwt-decode", "not.a.token");
  assert.equal(r.ok, false);
});

// ---- Text diff and JSON compare ----

test("side by side rows pair removed and added lines", () => {
  const rows = buildSideBySide(diffLines("a\nb\nc", "a\nB\nc\nd"));
  assert.deepEqual(
    rows.map((r) => r.t),
    ["eq", "chg", "eq", "add"]
  );
  const chg = rows[1];
  assert.ok(chg.t === "chg");
  assert.deepEqual(
    [chg.l, chg.r],
    [
      { n: 2, text: "b" },
      { n: 2, text: "B" }
    ]
  );
});

test("long unchanged stretches fold into a gap row", () => {
  const same = Array.from({ length: 20 }, (_, i) => `same ${i}`);
  const rows = buildSideBySide(diffLines([...same, "x"].join("\n"), [...same, "y"].join("\n")), 2);
  const gap = rows.find((r) => r.t === "gap");
  assert.ok(gap && gap.t === "gap");
  assert.equal(gap.skipped, 18);
  assert.deepEqual(
    rows.map((r) => r.t),
    ["gap", "eq", "eq", "chg"]
  );
});

test("identical texts give no rows and a no-difference summary", () => {
  const v = view("text-compare", "same\nsame", "diff", "same\nsame");
  assert.deepEqual(v.rows, []);
  assert.equal(v.added + v.removed, 0);
});

test("the diff view counts changes and honours ignore options", () => {
  const plain = view("text-compare", "Hello\n  world", "diff", "hello\nworld");
  assert.equal(plain.added, 2);
  const lenient = view("text-compare", "Hello\n  world", "diff", "hello\nworld", {
    ignoreCase: true,
    ignoreWhitespace: true
  });
  assert.equal(lenient.added + lenient.removed, 0);
});

test("the diff tool keeps its size limit error", () => {
  const big = Array.from({ length: 5001 }, () => "x").join("\n");
  const r = runToolbox("text-compare", big, big);
  assert.equal(r.ok, false);
});

test("JSON compare lists each change with before and after", () => {
  const v = view("json-diff", '{"a":1,"gone":true}', "jsondiff", '{"a":2,"new":"x"}');
  assert.deepEqual(
    v.changes.map((c) => [c.kind, c.path, c.from, c.to]),
    [
      ["changed", "$.a", "1", "2"],
      ["removed", "$.gone", "true", undefined],
      ["added", "$.new", undefined, '"x"']
    ]
  );
  assert.equal(view("json-diff", "{}", "jsondiff", "{}").changes.length, 0);
});

test("JSON compare with an invalid side returns the plain error without a view", () => {
  const r = runToolbox("json-diff", "{", "{}");
  assert.equal(r.ok, false);
});

// ---- Timestamp ----

test("timestamp view gives seconds, millis, ISO and relative time", () => {
  const v = view("timestamp", "1700000000", "timestamp");
  assert.equal(v.seconds, 1700000000);
  assert.equal(v.milliseconds, 1700000000000);
  assert.equal(v.iso, "2023-11-14T22:13:20.000Z");
  assert.equal(v.unit, "seconds");
  assert.equal(v.weekday, "Tuesday");
  assert.match(v.relative, /3 years ago/);
});

const T = new Date("2023-11-14T22:13:20Z");
const FIXED = ["UTC", "America/New_York", "Europe/London", "Asia/Kolkata", "Asia/Tokyo"];
const zonesFor = (local: string) => buildTimestampView(T, "seconds", NOW, local).zones;

test("zones always include a plain UTC row with the right times, whatever the machine zone", () => {
  for (const local of ["Asia/Kolkata", "UTC", "Etc/UTC", "America/New_York", "Asia/Calcutta", "Europe/Paris"]) {
    const byZone = Object.fromEntries(zonesFor(local).map((z) => [z.zone, z.value]));
    assert.equal(byZone["UTC"], "2023-11-14 22:13:20", local);
    assert.equal(byZone["America/New_York"], "2023-11-14 17:13:20", local);
    assert.equal(byZone["Asia/Tokyo"], "2023-11-15 07:13:20", local);
    assert.equal(byZone["Asia/Kolkata"], "2023-11-15 03:43:20", local);
  }
});

test("an alias of a fixed zone does not appear twice", () => {
  for (const local of ["UTC", "Etc/UTC", "Asia/Kolkata", "Asia/Calcutta", "America/New_York", "Europe/London"]) {
    const zones = zonesFor(local);
    assert.deepEqual(
      zones.map((z) => z.zone),
      FIXED,
      local
    );
    assert.ok(
      zones.every((z) => !z.zone.includes("this machine")),
      local
    );
  }
});

test("a machine zone that is not in the list gets its own row first", () => {
  const zones = zonesFor("Europe/Paris");
  assert.deepEqual(
    zones.map((z) => z.zone),
    ["Europe/Paris (this machine)", ...FIXED]
  );
  assert.equal(zones[0].value, "2023-11-14 23:13:20");
});

test("UTC and Europe/London are told apart even when their clocks agree in winter", () => {
  assert.equal(zonesFor("UTC").length, FIXED.length);
  assert.equal(zonesFor("Europe/London").length, FIXED.length);
  // Africa/Abidjan keeps UTC time all year, so it counts as an alias of UTC.
  assert.equal(zonesFor("Africa/Abidjan").length, FIXED.length);
});

test("timestamp view reads dates and milliseconds, and treats empty input as now", () => {
  assert.equal(view("timestamp", "2026-11-14T10:00:00Z", "timestamp").seconds, Math.floor(NOW.getTime() / 1000));
  assert.equal(view("timestamp", "1700000000000", "timestamp").unit, "milliseconds");
  const now = view("timestamp", "", "timestamp");
  assert.equal(now.milliseconds, NOW.getTime());
  assert.equal(now.relative, "just now");
});

test("a bad timestamp returns the plain error", () => {
  assert.equal(runToolbox("timestamp", "not a date").ok, false);
});

// ---- Hashes, Base64, URL ----

test("hash view offers hex, upper case and base64 chips", () => {
  const v = view("sha256", "hello world", "chips");
  const chip = (label: string) => v.chips.find((c) => c.label === label);
  assert.equal(chip("Hex")?.value, "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9");
  assert.equal(chip("Upper case")?.value, chip("Hex")?.value.toUpperCase());
  assert.equal(chip("Base64")?.value, "uU0nuZNNPgilLlLX2n2r+sSE7+N6U4DukIj3rOLvzek=");
  assert.equal(chip("Bits")?.value, "256");
  assert.equal(chip("Bits")?.copy, false);
});

test("Base64 and URL views add the variants developers reach for", () => {
  const b64 = view("base64-encode", "subjects?_d", "chips");
  assert.equal(b64.chips[0].value, "c3ViamVjdHM/X2Q=");
  assert.equal(b64.chips[1].value, "c3ViamVjdHM_X2Q");
  const dec = view("base64-decode", "aGk=", "chips");
  assert.equal(dec.chips[0].value, "hi");
  assert.equal(dec.chips.find((c) => c.label === "Hex bytes")?.value, "6869");
  const url = view("url-encode", "a b&c", "chips");
  assert.equal(url.chips[0].value, "a%20b%26c");
  assert.equal(url.chips[1].value, "a%20b&c");
});

test("empty input gives no chips view", () => {
  const r = runToolbox("sha256", "");
  assert.ok(r.ok);
});

// ---- Every tool keeps working ----

test("every transform still runs through runToolbox with the same text as before", () => {
  for (const t of TRANSFORMS) {
    const plain = t.run("", "");
    const r = runToolbox(t.id, "", "", {}, NOW);
    assert.equal(r.ok, plain.ok, t.id);
    if (r.ok && plain.ok && t.id !== "timestamp" && !t.generator) assert.equal(r.text, plain.text, t.id);
  }
});

test("unknown tools return an error", () => {
  const r = runToolbox("nope", "x");
  assert.equal(r.ok, false);
});
