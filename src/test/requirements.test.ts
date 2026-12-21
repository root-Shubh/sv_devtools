import { test } from "node:test";
import * as assert from "node:assert/strict";
import { installHint, renderCommand, TOOL_IDS, toolsNeeded } from "../mcp/requirements";

test("saved connections decide which programs are needed", () => {
  assert.deepEqual(toolsNeeded([], []), []);
  assert.deepEqual(toolsNeeded([{ name: "a", host: "h" }], [{ name: "d", kind: "mysql", database: "x" }]), [
    "ssh",
    "mysql"
  ]);
  assert.deepEqual(
    toolsNeeded(
      [],
      [
        { name: "p", kind: "postgres", database: "x" },
        { name: "s", kind: "sqlite", database: "f.db" }
      ]
    ),
    ["psql", "sqlite3"]
  );
});

test("every program has an install hint for each system", () => {
  for (const id of TOOL_IDS) {
    for (const platform of ["win32", "darwin", "linux"] as const) assert.ok(installHint(id, platform).length > 10);
  }
});

const vars = { target: "me@box", host: "box", user: "me", port: "", key: "C:\\my keys\\id" };

test("the SSH command template fills placeholders and leaves out empty optional parts", () => {
  assert.deepEqual(renderCommand("plink -ssh [-P {port}] [-i {key}] {target}", vars), {
    file: "plink",
    args: ["-ssh", "-i", "C:\\my keys\\id", "me@box"]
  });
  assert.deepEqual(renderCommand("plink [-P {port}] {host}", { ...vars, port: "2222" }).args, ["-P", "2222", "box"]);
});

test("a template that cannot be used says why", () => {
  assert.throws(() => renderCommand("plink {nope}", vars), /unknown placeholder/);
  assert.throws(() => renderCommand("plink -P {port} {host}", vars), /needs \{port\}/);
  assert.throws(() => renderCommand("  ", vars), /empty/);
  assert.throws(() => renderCommand("plink {host} & calc", vars), /not allowed/);
});
