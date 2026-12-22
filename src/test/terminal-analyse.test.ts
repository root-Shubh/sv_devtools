import { test } from "node:test";
import * as assert from "node:assert/strict";
import { analyse } from "../terminal/analyse";
import { findIssues } from "../terminal/detect";

const first = (output: string, pick = 0) => {
  const findings = findIssues(output);
  return analyse(output, findings[pick]);
};

test("findings remember their line, so the analyser can show what surrounds them", () => {
  const found = findIssues("ok\nsrc/a.ts(3,5): error TS2345: Bad\nwarn: deprecated thing\n");
  assert.deepEqual(
    found.map((f) => f.lineNo),
    [1, 2]
  );
});

test("a TypeScript error gives its code, place and hints", () => {
  const a = first(
    "> tsc\nsrc/app/main.ts(12,7): error TS2345: Argument of type 'string' is not assignable to 'number'.\nFound 1 error."
  );
  assert.equal(a.category, "TypeScript compiler");
  assert.equal(a.code, "TS2345");
  assert.deepEqual(a.location, { file: "src/app/main.ts", line: 12, col: 7 });
  assert.match(a.message, /^Argument of type/);
  assert.ok(a.causes.length > 0 && a.steps.length > 0);
});

test("a Node error lists its frames from the start to the failure, with libraries marked", () => {
  const out = [
    "node:internal/modules/cjs/loader:1228",
    "Error: boom",
    "    at run (/p/src/run.js:10:5)",
    "    at Object.<anonymous> (/p/src/index.js:3:1)",
    "    at Module._compile (node:internal/modules/cjs/loader:1554:14)",
    "    at /p/node_modules/x/index.js:1:1",
    ""
  ].join("\n");
  const a = first(out);
  assert.deepEqual(
    a.frames.map((f) => f.kind),
    ["library", "library", "app", "app"]
  );
  assert.equal(a.frames[3].fn, "run");
  assert.deepEqual(a.location, { file: "/p/src/run.js", line: 10, col: 5 });
});

test("Node's require stack does not hide the call chain", () => {
  const a = first(
    [
      "Error: Cannot find module './router'",
      "Require stack:",
      "- /w/src/server.js",
      "    at Module._load (node:internal/modules/cjs/loader:1051:27)",
      "    at Object.<anonymous> (/w/src/server.js:4:16)",
      ""
    ].join("\n")
  );
  assert.deepEqual(
    a.frames.map((f) => f.kind),
    ["app", "library"]
  );
  assert.deepEqual(a.location, { file: "/w/src/server.js", line: 4, col: 16 });
});

test("a missing module is told apart from a missing file", () => {
  const pkg = first("Error: Cannot find module 'left-pad'\n    at x (/a/b.js:1:1)");
  assert.equal(pkg.code, "MODULE_NOT_FOUND");
  assert.match(pkg.title, /left-pad/);
  assert.match(pkg.steps.join(" "), /install/i);
  const rel = first("Error: Cannot find module './util'\n");
  assert.match(rel.causes.join(" "), /path|built/i);
});

test("a Python traceback reads from the first call to the error", () => {
  const out = [
    "Traceback (most recent call last):",
    '  File "app.py", line 8, in <module>',
    "    main()",
    '  File "/usr/lib/python3/site-packages/lib.py", line 4, in main',
    "    x = 1 / 0",
    "ZeroDivisionError: division by zero"
  ].join("\n");
  // The header line and the final line are both findings. Either one explains the whole traceback.
  for (const pick of [0, 1]) {
    const a = first(out, pick);
    assert.deepEqual(
      a.frames.map((f) => [f.file, f.kind]),
      [
        ["app.py", "app"],
        ["/usr/lib/python3/site-packages/lib.py", "library"]
      ]
    );
    assert.equal(a.location?.file, "app.py");
    assert.match(a.message, /division by zero/);
  }
});

test("a port that is in use names the port and how to find what holds it", () => {
  const a = first("Error: listen EADDRINUSE: address already in use :::3000");
  assert.equal(a.code, "EADDRINUSE");
  assert.match(a.title, /3000/);
  assert.match(a.steps[0], /:3000/);
});

test("Rust and ESLint put the place on another line", () => {
  const rust = first("error[E0425]: cannot find value `x`\n --> src/main.rs:2:5\n");
  assert.equal(rust.code, "E0425");
  assert.deepEqual(rust.location, { file: "src/main.rs", line: 2, col: 5 });
  const lint = first("/p/src/a.ts\n  12:5  error  'x' is defined but never used  no-unused-vars\n");
  assert.deepEqual(lint.location, { file: "/p/src/a.ts", line: 12, col: 5 });
});

test("a host and port are not mistaken for a file and a line", () => {
  const a = first("Error: connect ECONNREFUSED 127.0.0.1:5432");
  assert.equal(a.location, undefined);
  assert.equal(a.code, "ECONNREFUSED");
});

test("the output map marks errors and where this one sits", () => {
  const out = Array.from({ length: 100 }, (_, i) => (i === 50 ? "error: bad" : `line ${i}`)).join("\n");
  const a = first(out);
  assert.equal(a.ticks.length, 80);
  assert.ok(a.ticks.includes("e"));
  assert.ok(a.position > 0.45 && a.position < 0.55);
  assert.equal(a.context.filter((c) => c.focus).length, 1);
});

test("an unknown error still gets a breakdown, and a stale line does not crash", () => {
  const a = analyse("something failed here", { severity: "error", line: "something failed here", lineNo: 9 });
  assert.equal(a.category, "Terminal output");
  assert.ok(a.steps.length > 0);
  assert.equal(analyse("", { severity: "error", line: "gone", lineNo: 0 }).context.length, 1);
});
