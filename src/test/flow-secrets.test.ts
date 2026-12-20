import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  hasHigh,
  isAllowed,
  mask,
  parseAllowlist,
  scanDiff,
  scanText,
  globToRegExp,
  entropy
} from "../flow/secretScan";

// Fixtures are assembled at run time so this file never contains a literal that secret scanners flag.
const j = (...p: string[]) => p.join("");
const GH = j("gh", "p_", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8");
const AWS = j("AK", "IA", "ABCDEFGHIJKLMNOP");
const SLACK = j("xo", "xb-", "123456789012-abcdefABCDEF123456");
const STRIPE = j("sk", "_live_", "abcdefghijklmnopqrstuvwx");
const GOOGLE = j("AI", "za", "SyA1234567890abcdefghijklmnopqrstuv");
const GITLAB = j("gl", "pat-", "abcdefghij1234567890");
const JWT = j("ey", "JhbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", ".", "abcDEF123_-xyz");
const PEM = j("-----BEGIN ", "RSA PRIVATE KEY", "-----");

const rules = (text: string) => scanText(text, { file: "a.ts" }).map((f) => f.rule);

test("detects each token family with the right severity", () => {
  const cases: [string, string, string][] = [
    [`const t = "${GH}";`, "github-token", "high"],
    [`aws = ${AWS}`, "aws-key", "high"],
    [`SLACK=${SLACK}`, "slack-token", "high"],
    [`k: '${STRIPE}'`, "stripe-live", "high"],
    [`key=${GOOGLE}`, "google-key", "high"],
    [`${GITLAB}`, "gitlab-token", "high"],
    [`${PEM}`, "private-key", "high"],
    [`Authorization: ${JWT}`, "jwt", "medium"],
    [`db = "postgres://admin:Sup3rS3cret@db.internal:5432/app"`, "connection-string", "high"],
    [`password = "hunter2hunter2"`, "password-assignment", "high"],
    [`  "client_secret": "zZ9xY8wV7uT6sR5q"`, "password-assignment", "high"],
    [`contact: jane.doe@corp-mail.org`, "pii-email", "low"],
    [`call +91 98765 43210 today`, "pii-phone", "low"],
    [`call (415) 555-2671 today`, "pii-phone", "low"]
  ];
  for (const [text, rule, severity] of cases) {
    const f = scanText(text, { file: "x" });
    assert.ok(
      f.some((x) => x.rule === rule && x.severity === severity),
      `${rule} in: ${text.replace(/[A-Za-z0-9]{12,}/g, "...")} got ${rules(text)}`
    );
  }
});

test("high entropy value near a key-like name is medium", () => {
  const f = scanText(`const apiToken = "q8Zr2LmN7vXk4TpW9sYd3BfH6aJc";`, { file: "x" });
  assert.deepEqual(
    f.map((x) => [x.rule, x.severity]),
    [["high-entropy", "medium"]]
  );
  assert.deepEqual(rules(`const apiToken = "aaaaaaaaaaaaaaaaaaaaaaaa";`), []);
  assert.ok(entropy("aaaa") < entropy("abcd"));
});

test("does not flag ordinary code, placeholders or references", () => {
  const clean = [
    `const password = process.env.DB_PASSWORD;`,
    `password = getPassword()`,
    `password: req.body.password`,
    `password = "<your password>"`,
    `password=changeme-please`,
    `secret: \${SECRET_VALUE}`,
    `const token = "xxxxxxxxxxxxxxxxxxxxxxxx";`,
    `url = "https://example.com/path"`,
    `https://user@host/path`,
    `mail noreply@example.com or you@example.com`,
    `const id = 1234567890123;`,
    `version 2.0.0 built 2026-12-19 at 10:20:30`,
    `postgres://user:\${PASSWORD}@localhost/db`,
    `// no secrets here`
  ];
  for (const line of clean) assert.deepEqual(rules(line), [], line);
});

test("findings mask the secret and never contain it", () => {
  const [f] = scanText(`token = ${GH}`, { file: "a.ts" });
  assert.equal(f.rule, "github-token");
  assert.ok(!JSON.stringify(f).includes(GH));
  assert.ok(!f.message.includes(GH.slice(6, -6)));
  assert.match(f.masked, /^ghp_\*{6}[A-Za-z0-9]{2}$/);
  assert.equal(f.line, 1);
  assert.equal(f.column, 9);
  assert.equal(f.length, GH.length);
});

test("mask hides the middle of short and long values", () => {
  assert.equal(mask("abc"), "a***");
  assert.equal(mask("abcdefgh"), "a*******");
  assert.equal(mask("abcdefghijkl"), "ab******kl");
  assert.equal(mask("abcdefghijklmnopqrst"), "abcd******st");
});

test("inline marker allows a line, or the line after a marker comment", () => {
  assert.deepEqual(rules(`token = ${GH} // devtool:allow-secret`), []);
  assert.deepEqual(rules(`// devtool:allow-secret\ntoken = ${GH}`), []);
  assert.deepEqual(rules(`// devtool:allow-secret\n\ntoken = ${GH}`), ["github-token"]);
});

test("allowlist: paths, rules and fingerprints", () => {
  const text = `token = ${GH}`;
  const [f] = scanText(text, { file: "docs/a.md" });
  const allow = parseAllowlist(JSON.stringify({ paths: ["docs/**"], rules: [], fingerprints: [] }));
  assert.equal(isAllowed(f, allow), true);
  assert.equal(scanText(text, { file: "src/a.md", allow }).length, 1);
  assert.equal(
    scanText(text, { file: "src/a.md", allow: { paths: [], rules: ["github-token"], fingerprints: [] } }).length,
    0
  );
  assert.equal(
    scanText(text, { file: "src/a.md", allow: { paths: [], rules: [], fingerprints: [f.fingerprint] } }).length,
    0
  );
  assert.deepEqual(parseAllowlist("{}"), { paths: [], rules: [], fingerprints: [] });
  assert.throws(() => parseAllowlist("not json"));
});

test("globs", () => {
  assert.equal(globToRegExp("docs/**").test("docs/a/b.md"), true);
  assert.equal(globToRegExp("*.md").test("a/b.md"), false);
  assert.equal(globToRegExp("**/*.md").test("a/b.md"), true);
  assert.equal(globToRegExp("**/*.md").test("b.md"), true);
  assert.equal(globToRegExp("a?.ts").test("ab.ts"), true);
  assert.equal(globToRegExp("a.ts").test("axts"), false);
});

test("scanDiff reports only added lines with new-file line numbers", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "index 111..222 100644",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1,2 +10,3 @@",
    ` const old = "${GH}";`,
    `-const gone = "${AWS}";`,
    "+const ok = 1;",
    `+const added = "${SLACK}";`,
    "diff --git a/b.txt b/b.txt",
    "--- /dev/null",
    "+++ b/b.txt",
    "@@ -0,0 +1 @@",
    `+pass=${"x"}`,
    '+password: "Tr0ub4dor&3xyz"\r'
  ].join("\n");
  const f = scanDiff(diff);
  assert.deepEqual(
    f.map((x) => [x.file, x.line, x.rule]),
    [
      ["src/a.ts", 12, "slack-token"],
      ["b.txt", 2, "password-assignment"]
    ]
  );
  assert.equal(hasHigh(f), true);
});

test("scanDiff honours the marker on an added line and the one before", () => {
  const diff = [
    "+++ b/a.ts",
    "@@ -0,0 +1,3 @@",
    `+x = "${GH}" // devtool:allow-secret`,
    "+// devtool:allow-secret",
    `+y = "${GH}"`
  ].join("\n");
  assert.deepEqual(scanDiff(diff), []);
});

test("commit messages and PR bodies are scanned as text", () => {
  assert.equal(hasHigh(scanText(`SVDEV-1 #comment oops ${GH}`)), true);
  assert.equal(hasHigh(scanText(`SVDEV-1 #comment fine\n\nCo-Authored-By: C <noreply@anthropic.com>`)), false);
});

test("no catastrophic backtracking on 1 MB hostile inputs", () => {
  const inputs: Record<string, string> = {
    letters: "a".repeat(1_000_000),
    spaces: " ".repeat(1_000_000),
    lines: ("password = " + "a".repeat(30) + "\n").repeat(30_000).slice(0, 1_000_000),
    pwdSpaces: "password" + " ".repeat(1_000_000),
    ats: "a@".repeat(500_000),
    dots: "a@b" + ".b".repeat(500_000),
    digits: "1 ".repeat(500_000),
    dashes: "-".repeat(1_000_000),
    slashes: "a://b:".repeat(160_000),
    keyish: 'key="' + "A".repeat(999_000),
    bytes: "-----BEGIN ".repeat(90_000)
  };
  for (const [name, text] of Object.entries(inputs)) {
    const t0 = Date.now();
    scanText(text, { file: "big" });
    const ms = Date.now() - t0;
    assert.ok(ms < 3000, `${name} took ${ms} ms`);
  }
});

test("line ending safety: CRLF and LF give the same findings", () => {
  const lf = `a\ntoken = ${GH}\npassword = "hunter2hunter2"\n`;
  const crlf = lf.replace(/\n/g, "\r\n");
  const strip = (t: string) => scanText(t).map((f) => [f.line, f.column, f.rule]);
  assert.deepEqual(strip(crlf), strip(lf));
});
