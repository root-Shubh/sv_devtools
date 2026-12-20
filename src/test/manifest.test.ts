import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "fs";
import { join } from "path";
import { handleRpc } from "../mcp/server";
import type { ToolDeps } from "../mcp/tools";

const pkg = JSON.parse(readFileSync(join(__dirname, "..", "..", "package.json"), "utf8")) as {
  version: string;
  contributes: { commands: { command: string; title: string; category?: string }[] };
};

test("command titles carry the product name once, through the category", () => {
  for (const c of pkg.contributes.commands) {
    assert.equal(c.category, "Dev Tool", c.command);
    assert.doesNotMatch(c.title, /^Dev Tool\b/, c.command);
  }
});

test("the tool server reports the extension version", async () => {
  const out = (await handleRpc({ id: 1, method: "initialize" }, {} as ToolDeps)) as {
    result: { serverInfo: { version: string } };
  };
  assert.equal(out.result.serverInfo.version, pkg.version);
});
