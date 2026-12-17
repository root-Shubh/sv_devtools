import { test } from "node:test";
import * as assert from "node:assert/strict";
import { startServer } from "../mcp/server";
import { ToolDeps } from "../mcp/tools";
import { assertReadOnlySql, dbCommand, httpsBase, sshArgs } from "../mcp/validate";
import { mcpArgs } from "../mcp/client";

const deps: ToolDeps = {
  ssh: () => [{ name: "box", host: "example.com", user: "me" }],
  db: () => [],
  secret: async () => undefined,
  setting: () => "",
  index: async () => []
};

test("connection details and queries are validated", () => {
  assert.throws(() => sshArgs({ name: "x", host: "-oProxyCommand=calc" }));
  assert.throws(() => dbCommand({ name: "x", kind: "postgres", database: "host=evil" }));
  assert.equal(assertReadOnlySql("select 1;"), "select 1");
  for (const bad of ["delete from t", "select 1; drop table t", "select 1 \\! ls"]) {
    assert.throws(() => assertReadOnlySql(bad), Error, bad);
  }
  assert.throws(() => httpsBase("http://jira.example.com"));
});

test("tool server needs the token and refuses browsers", async () => {
  const server = await startServer(deps);
  const call = async (headers: Record<string, string>, method: string, params?: object) =>
    fetch(server.url, { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const auth = { authorization: `Bearer ${server.token}` };
  try {
    assert.equal((await call({}, "tools/list")).status, 401);
    assert.equal((await call({ ...auth, origin: "https://evil.example" }, "tools/list")).status, 401);
    const list = (await (await call(auth, "tools/list")).json()) as { result: { tools: { name: string }[] } };
    assert.ok(list.result.tools.some((t) => t.name === "ssh_run"));
    const res = await call(auth, "tools/call", { name: "list_connections", arguments: {} });
    assert.match(await res.text(), /example\.com/);
    const missing = await call(auth, "tools/call", { name: "jira_get_issue", arguments: { key: "A-1" } });
    assert.match(await missing.text(), /"isError":true/);
  } finally {
    server.close();
  }
});

test("only read tools are pre-allowed, and only when nothing can prompt", () => {
  const read = mcpArgs("claude", "u", "f", "read").join(" ");
  assert.match(read, /mcp__devtool__github_get_file/);
  assert.doesNotMatch(read, /ssh_run|db_query/);
  assert.deepEqual(mcpArgs("claude", "u", "f", "terminal"), ["--mcp-config", "f"]);
});
