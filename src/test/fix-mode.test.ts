import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as path from "node:path";
import { fixMode, fixRequest } from "../ai/agents";

test("Fix with Dev Chat is read only unless editing was chosen", () => {
  assert.equal(fixMode(undefined), "read");
  assert.equal(fixMode("read"), "read");
  assert.equal(fixMode("full"), "read");
  assert.equal(fixMode("auto"), "auto");
});

test("the request asks for edits only when edits are allowed", () => {
  assert.match(fixRequest("read", "Error: x"), /Do not change any files[\s\S]*Error: x/);
  assert.match(fixRequest("auto", "Error: x"), /make the smallest change[\s\S]*Error: x/);
});

test("a workspace cannot override the fix mode, and it defaults to read only", () => {
  const manifest = JSON.parse(readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
  const settings = [manifest.contributes.configuration].flat().map((c) => c.properties);
  const setting = Object.assign({}, ...settings)["devtool.terminal.fixMode"];
  assert.equal(setting.default, "read");
  assert.equal(setting.scope, "machine");
});
