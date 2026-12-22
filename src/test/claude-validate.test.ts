import { test } from "node:test";
import * as assert from "node:assert/strict";
import { checkMarkdown, parseJson, settingsError } from "../claude/validate";
import { hasSecrets, maskText, summarize } from "../claude/mask";

const md = (front: string, body = "# Title\n") => `---\n${front}\n---\n${body}`;

test("valid frontmatter is read, including quoted, block, list and nested values", () => {
  for (const front of [
    'name: demo\ndescription: "Use when: a \\"release\\" is due"',
    "name: demo\ndescription: 'it''s fine'",
    "name: demo\ndescription: >-\n  first line\n  second: line\ntools:\n  - Read\n  - Grep",
    "name: demo\ndescription: Reviews code\nhooks:\n  PreToolUse:\n    - matcher: Bash\nargument-hint: [issue]",
    "name: demo\ndescription: see https://example.com/a # comment",
    'name: demo\ndescription: "spans\n  two lines"'
  ]) {
    assert.equal(checkMarkdown("agents", md(front)).error, undefined, front);
  }
  assert.equal(checkMarkdown("agents", md('name: a\ndescription: "Use: now"')).description, "Use: now");
  assert.equal(checkMarkdown("skills", "\uFEFF# Ship it\r\ntext").description, "Ship it");
});

test("broken frontmatter is reported with a reason that does not quote values", () => {
  const cases: [string, RegExp][] = [
    ["---\nname: a\n", /not closed/],
    ["\n---\nname: a\n---\n", /first line/],
    [md("description: Use when: hunter2"), /line 2: put the value in quotes/],
    [md('description: "hunter2'), /never closed/],
    [md("tools: *"), /cannot start with \*/],
    [md("name: a\nname: b"), /appears twice/],
    [md("just text"), /expected "field: value"/]
  ];
  for (const [text, reason] of cases) {
    const error = checkMarkdown("skills", text).error ?? "";
    assert.match(error, reason, text);
    assert.doesNotMatch(error, /hunter2/);
  }
});

test("agents need a name and description; skills and commands do not", () => {
  assert.match(checkMarkdown("agents", "plain").error ?? "", /need frontmatter/);
  assert.match(checkMarkdown("agents", md("description: d")).error ?? "", /"name"/);
  assert.match(checkMarkdown("agents", md("name: a")).error ?? "", /"description"/);
  assert.match(checkMarkdown("agents", md("name: a:b\ndescription: d")).error ?? "", /agent name/);
  assert.equal(checkMarkdown("commands", "Run the tests.").error, undefined);
});

test("JSON errors give a place and never the content", () => {
  for (const text of ['{"token": "hunter2",}', '{"token": hunter2}', "{\n // hunter2\n}", '{"a":1} hunter2']) {
    const { error } = parseJson(text);
    assert.match(error ?? "", /not valid JSON at line \d+, column \d+/, text);
    assert.doesNotMatch(error ?? "", /hunter2/);
  }
  assert.match(parseJson('{\n  "a": 1,\n}').error ?? "", /line 3, column 1/);
  assert.deepEqual(parseJson('\uFEFF{"a":[1,true,null,"x"]}').value, { a: [1, true, null, "x"] });
});

test("settings and MCP shapes are checked", () => {
  assert.equal(
    settingsError({
      permissions: { allow: ["Bash(ls)"] },
      env: { A: "b" },
      hooks: { Stop: [{ hooks: [{ type: "command", command: "x" }] }] }
    }),
    undefined
  );
  assert.match(settingsError([]) ?? "", /object/);
  assert.match(settingsError({ permissions: { deny: "x" } }) ?? "", /permissions\.deny/);
  assert.match(settingsError({ env: { A: 1 } }) ?? "", /env/);
  assert.match(settingsError({ hooks: { Stop: [{ type: "command" }] } }) ?? "", /"hooks" list/);
  assert.match(settingsError({ hooks: { Stop: [{ hooks: [{ type: "http" }] }] } }) ?? "", /needs "url"/);
  assert.equal(settingsError({ mcpServers: { a: { command: "npx" } } }, true), undefined);
  assert.match(settingsError({ mcpServers: { a: { url: "https://x" } } }, true) ?? "", /needs "command"/);
  assert.match(settingsError({}, true) ?? "", /mcpServers/);
});

test("secrets are masked in commands, addresses and by key", () => {
  for (const text of [
    "curl -H 'X-Api-Key: hunter2' https://x",
    'curl -H "Authorization: Bearer hunter2hunter2" https://x',
    "-H Authorization: Bearer hunter2hunter2",
    "MY_TOKEN=hunter2 run",
    "tool --api-key hunter2",
    "tool --password=hunter2",
    "curl -u me:hunter2 https://x",
    "https://me:hunter2@example.com/a",
    "https://example.com/mcp?k=hunter2&x=1",
    "Cookie: hunter2"
  ]) {
    assert.doesNotMatch(maskText(text), /hunter2/, text);
  }
  for (const rule of ["Bash(npm run test:*)", "Bash(gh auth:*)", "Bash(git log --author=me)", "Read(./.env)"]) {
    assert.equal(maskText(rule), rule);
  }
});

test("a summary shows env and header names only", () => {
  const settings = {
    env: { PLAIN: "hunter2" },
    mcpServers: {
      a: { type: "http", url: "https://example.com", headers: { "X-Thing": "hunter2" } },
      b: { command: "npx", args: ["-H", "X-Thing: hunter2"], env: { OTHER: "hunter2" } }
    },
    hooks: { Stop: [{ hooks: [{ type: "command", command: "TOKEN=hunter2 ./x.sh" }] }] },
    apiKeyHelper: "/bin/hunter2"
  };
  const text = JSON.stringify(summarize(settings));
  assert.doesNotMatch(text, /hunter2/);
  assert.match(text, /PLAIN=••••/);
  assert.match(text, /X-Thing=••••/);
  assert.match(text, /apiKeyHelper/);
  assert.equal(hasSecrets(settings, ""), true);
  assert.equal(hasSecrets({ env: {} }, "{}"), false);
  assert.equal(hasSecrets({ a: { clientSecret: "x" } }, "{}"), true);
  assert.equal(hasSecrets({ permissions: { allow: ["Bash(gh auth:*)"] } }, '["Bash(gh auth:*)"]'), false);
});
