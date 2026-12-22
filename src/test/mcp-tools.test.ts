// Every tool the agents share, run with a stand-in for the network and for the client programs.
import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildIndex } from "../index/indexer";
import { callTool, ToolDeps, TOOLS } from "../mcp/tools";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-tools-"));
fs.writeFileSync(path.join(dir, "a.ts"), 'import { b } from "./b";\nexport function alpha() { return b; }\n');
fs.writeFileSync(path.join(dir, "b.ts"), "export const b = 1;\n");
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const settings: Record<string, string> = {
  "jira.url": "https://x.atlassian.net",
  "jira.email": "a@b.c",
  "gitlab.url": "https://git.example.com"
};
const deps: ToolDeps = {
  ssh: () => [{ name: "box", host: "example.com", user: "me", port: 2222 }],
  db: () => [{ name: "local", kind: "sqlite", database: "app.db" }],
  secret: async (key) => (key.startsWith("devtool.token.") ? "tok-12345" : undefined),
  setting: (key) => settings[key] ?? "",
  index: () => buildIndex([dir]),
  // Node stands in for ssh and the database client: it is a real program that rejects their options.
  program: () => process.execPath
};

test("the code tools search the indexed files", async () => {
  assert.match(await callTool("code_symbols", { query: "alpha" }, deps), /alpha/);
  assert.match(await callTool("code_search", { query: "return b" }, deps), /a\.ts/);
  assert.match(await callTool("code_related", { file: "a.ts" }, deps), /Imports:[\s\S]*b\.ts/);
  assert.match(await callTool("code_related", { file: "zz.ts" }, deps), /not in the index/);
});

test("the service tools call only their own server, with their own header", async (t) => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: { headers: Record<string, string> }) => {
    seen.push({ url, headers: init.headers });
    return new Response("body with password=hunter2");
  });
  const calls: [string, Record<string, string>, RegExp, string][] = [
    ["github_search_code", { query: "x y" }, /^https:\/\/api\.github\.com\/search\/code\?.*q=x%20y/, "authorization"],
    [
      "github_get_file",
      { repo: "o/r", path: "src/a b.ts" },
      /\/repos\/o\/r\/contents\/src\/a%20b\.ts$/,
      "authorization"
    ],
    [
      "gitlab_search_code",
      { project: "g/p", query: "q" },
      /^https:\/\/git\.example\.com\/api\/v4\/projects\/g%2Fp\/search/,
      "private-token"
    ],
    [
      "gitlab_get_file",
      { project: "g/p", path: "a.ts" },
      /\/repository\/files\/a\.ts\/raw\?ref=HEAD$/,
      "private-token"
    ],
    ["jira_get_issue", { key: "A-1" }, /^https:\/\/x\.atlassian\.net\/rest\/api\/3\/issue\/A-1$/, "authorization"],
    ["jira_search", { jql: "project = A" }, /\/search\/jql\?.*jql=project%20%3D%20A/, "authorization"]
  ];
  for (const [name, args, url, header] of calls) {
    const out = await callTool(name, args, deps);
    assert.match(seen.at(-1)!.url, url, name);
    assert.ok(seen.at(-1)!.headers[header], `${name} sends ${header}`);
    assert.doesNotMatch(out, /hunter2/, "replies are redacted");
  }
  await assert.rejects(() => callTool("github_get_file", { repo: "o/..", path: "a" }, deps), /owner\/name/);
  await assert.rejects(() => callTool("github_get_file", { repo: "o/r", path: "../a" }, deps), /Invalid file path/);
});

test("a refused request and a missing token give a readable error", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("denied", { status: 403 }));
  await assert.rejects(() => callTool("jira_get_issue", { key: "A-1" }, deps), /403/);
  const none = { ...deps, secret: async () => undefined };
  await assert.rejects(() => callTool("github_search_code", { query: "x" }, none), /Set Service Token/);
});

test("ssh and database tools run the client program and refuse unknown names and writes", async () => {
  // Node does not know these options, so the run fails with its complaint: proof the program was started.
  await assert.rejects(() => callTool("ssh_run", { connection: "box", command: "ls" }, deps), /bad option|-o/);
  await assert.rejects(
    () => callTool("db_query", { connection: "local", sql: "select 1" }, deps),
    /bad option|-readonly/
  );
  await assert.rejects(() => callTool("ssh_run", { connection: "nope", command: "ls" }, deps), /No saved connection/);
  await assert.rejects(() => callTool("db_query", { connection: "local", sql: "delete from t" }, deps), /read query/);
  await assert.rejects(() => callTool("db_query", { connection: "local" }, deps), /Missing argument: sql/);
  await assert.rejects(() => callTool("nothing", {}, deps), /Unknown tool/);
});

test("every tool declares the arguments it needs", () => {
  for (const tool of TOOLS) assert.ok((tool.inputSchema as { required: string[] }).required, tool.name);
});
