import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildIndex, findFile, related, searchSymbols, searchText } from "../index/indexer";
import { toMapFiles } from "../index/mapHtml";

test("index finds symbols and import links, and skips secrets, dependencies and links", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "idx-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "out-"));
  const write = (p: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), text);
  };
  write("src/a.ts", 'import { b } from "./lib/b";\nexport class Alpha {}\n');
  write("src/lib/b.ts", "export const b = () => 1;\n");
  write("node_modules/x/index.js", "function hidden() {}\n");
  write("src/secrets.ts", "export const token = 'do-not-index';\n");
  fs.writeFileSync(path.join(outside, "o.ts"), "export class Outside {}\n");
  fs.symlinkSync(outside, path.join(root, "linked"), "junction");
  try {
    const files = await buildIndex([root]);
    assert.deepEqual(files.map((f) => f.name).sort(), ["src/a.ts", "src/lib/b.ts"]);
    assert.match(searchSymbols(files, "alph")[0], /^class Alpha {2}src\/a\.ts:2/);
    assert.equal(searchText(files, "do-not-index").length, 0);
    const b = findFile(files, "lib/b.ts");
    assert.ok(b);
    assert.deepEqual(
      related(files, b).importedBy.map((f) => f.name),
      ["src/a.ts"]
    );
    assert.equal(toMapFiles(files).filter((f) => f.importedBy.length).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
