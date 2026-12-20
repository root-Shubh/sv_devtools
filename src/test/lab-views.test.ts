import { test } from "node:test";
import * as assert from "node:assert/strict";
import { runToolbox, ToolView } from "../workbench/views";
import { TRANSFORMS, runTransform } from "../workbench/transforms";
import { TOOL_VIEWS } from "../workbench/registry";
import { buildTable, tableToCsv, tableToJson, tableToMarkdown, MAX_TABLE_ROWS } from "../lab/table";
import { buildWorkbenchHtml } from "../workbench/html";

const NOW = new Date("2026-11-14T10:00:00Z");

function view<K extends ToolView["kind"]>(id: string, input: string, kind: K, extra = "", options = {}) {
  const r = runToolbox(id, input, extra, options, NOW);
  assert.equal(r.ok, true, JSON.stringify(r));
  if (!r.ok) throw new Error("unreachable");
  assert.equal(r.view?.kind, kind);
  return r.view as Extract<ToolView, { kind: K }>;
}

test("Color tool: conversions, contrast with verdicts, ramp and colour vision rows", () => {
  const v = view("color", "#1f6feb", "color", "#ffffcc");
  assert.equal(v.hex, "#1f6feb");
  assert.equal(v.formats.find((f) => f.label === "RGB")?.value, "rgb(31 111 235)");
  assert.equal(v.contrasts.length, 5); // light, dark, custom, white text, black text
  assert.match(v.contrasts[2].label, /custom \(#ffffcc\)/);
  assert.equal(v.ramp.length, 11);
  assert.deepEqual(
    v.cvd.map((c) => c.kind),
    ["normal", "protan", "deutan", "tritan", "mono"]
  );
  const onWhite = v.contrasts[0].verdicts;
  assert.equal(onWhite.aaText, onWhite.ratio >= 4.5);
  const r = runToolbox("color", "#fff", "", {}, NOW);
  assert.ok(r.ok && r.text.includes("21.00:1"));
});

test("Color tool reports unreadable colours and unreadable backgrounds", () => {
  const bad = runToolbox("color", "not a colour", "", {}, NOW);
  assert.equal(bad.ok, false);
  const bg = runToolbox("color", "#fff", "zzz", {}, NOW);
  assert.equal(bg.ok, false);
  if (!bg.ok) assert.match(bg.message, /^Background:/);
  assert.equal(runToolbox("color", "", "", {}, NOW).ok, false);
});

test("Palette lab: options choose purpose, mode and surface; a fix is offered when checks fail", () => {
  const v = view("palette", "#ff0000, #fe0101, #00ff00", "palette", "", { purpose: "categorical", mode: "light" });
  assert.equal(v.analysis.overall, "fail");
  assert.ok(v.fix);
  assert.equal(v.matrices.normal.length, 3);
  assert.equal(v.matrices.normal[0][0], 0);
  assert.match(v.exports.css, /^:root \{/);
  const dark = view("palette", "#4f9cf0", "palette", "", { mode: "dark" });
  assert.equal(dark.surface, "#1e1e1e");
  const custom = view("palette", "#4f9cf0", "palette", "#000000", { mode: "dark" });
  assert.equal(custom.surface, "#000000");
  const ramp = view("palette", "#82aae6,#5f8fd8,#3f72c4,#2d5aa8,#1b3f90", "palette", "", { purpose: "sequential" });
  assert.equal(ramp.purpose, "sequential");
  assert.equal(ramp.fix, undefined);
  const text = runToolbox("palette", "#ff0000,#fe0101", "", {}, NOW);
  assert.ok(text.ok && /FAIL/.test(text.text) && /Suggested fix/.test(text.text));
});

test("Token contrast view lists the worst pair first", () => {
  const v = view("tokens", "--text: #111\n--text-dim: #aaa\n--surface: #fff", "tokens");
  assert.equal(v.report.pairs.length, 2);
  assert.equal(v.report.pairs[0].fg, "--text-dim");
  assert.equal(runToolbox("tokens", "", "", {}, NOW).ok, false);
});

test("Data converter tool uses its format options", () => {
  const r = runToolbox("data-convert", '{"a":[1,2],"b":{"c":"d"}}', "", { from: "auto", to: "yaml" }, NOW);
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.text, "a:\n  - 1\n  - 2\nb:\n  c: d\n");
  const x = runToolbox("data-convert", "a: 1\nb: 2", "", { from: "yaml", to: "xml", indent: "4" }, NOW);
  assert.ok(x.ok && /<root>\n {4}<a>1<\/a>/.test(x.text));
  const bad = runToolbox("data-convert", "{oops", "", { from: "json", to: "yaml" }, NOW);
  assert.equal(bad.ok, false);
  assert.equal(runTransform("json-to-yaml", '{"a":1}').ok, true);
  assert.equal(runTransform("yaml-to-json", "a: [1, 2]").ok, true);
});

test("JSON to types tool picks the language from its option", () => {
  const go = runToolbox("json-to-types", '{"user_id":1}', "", { target: "go" }, NOW);
  assert.ok(go.ok && /UserID +int64/.test(go.text));
  const ts = runToolbox("json-to-types", '{"user_id":1}', "", {}, NOW);
  assert.ok(ts.ok && /export interface Root/.test(ts.text));
});

test("Table viewer: JSON, NDJSON, CSV, column types and stats", () => {
  const json = JSON.stringify([
    { id: 1, name: "a", when: "2026-01-02", ok: true, tags: ["x"], score: 1.5 },
    { id: 2, name: "b", when: "2026-02-03", ok: false, tags: [], score: null },
    { id: 3, name: "a", when: "2026-03-04", ok: true, tags: ["y"], score: 4.5 }
  ]);
  const v = view("table", json, "table");
  assert.equal(v.total, 3);
  const by = Object.fromEntries(v.columns.map((c) => [c.name, c]));
  assert.equal(by.id.type, "number");
  assert.equal(by.name.type, "text");
  assert.equal(by.when.type, "date");
  assert.equal(by.ok.type, "boolean");
  assert.equal(by.tags.type, "json");
  assert.equal(by.name.distinct, 2);
  assert.equal(by.score.nulls, 1);
  assert.equal(by.score.min, "1.5");
  assert.equal(by.score.max, "4.5");
  assert.equal(
    by.id.bins?.reduce((a, b) => a + b, 0),
    3
  );
  assert.equal(v.rows[1][4], "[]");
  const csv = view("table", "a,b\n1,x\n2,y\n", "table");
  assert.equal(csv.source, "csv");
  assert.equal(csv.columns[0].type, "number");
  const nd = view("table", '{"a":1}\n{"a":2,"b":"z"}', "table");
  assert.deepEqual(
    nd.columns.map((c) => c.name),
    ["a", "b"]
  );
  const wrapped = view("table", '{"items":[{"a":1},{"a":2}]}', "table");
  assert.equal(wrapped.total, 2);
  assert.equal(runToolbox("table", "", "", {}, NOW).ok, false);
  assert.equal(runToolbox("table", "[]", "", {}, NOW).ok, false);
});

test("Table viewer caps rows at 5,000 and says so", () => {
  const rows = Array.from({ length: 6000 }, (_, i) => ({ n: i }));
  const t = buildTable(JSON.stringify(rows));
  assert.ok(t.ok);
  if (!t.ok) return;
  assert.equal(t.data.shown, MAX_TABLE_ROWS);
  assert.equal(t.data.total, 6000);
  assert.equal(t.data.truncated, true);
  assert.equal(t.data.columns[0].max, "5999"); // statistics use every row
});

test("Table copy serialisers: CSV quoting, JSON keys, Markdown escaping", () => {
  const names = ["a", "b|c"];
  const rows = [
    [1, 'x,"y"'],
    [null, "p|q\nr"]
  ];
  assert.equal(tableToCsv(names, rows), 'a,b|c\n1,"x,""y"""\n,"p|q\nr"\n');
  assert.deepEqual(JSON.parse(tableToJson(names, rows)), [
    { a: 1, "b|c": 'x,"y"' },
    { a: null, "b|c": "p|q\nr" }
  ]);
  assert.equal(tableToMarkdown(names, rows), '| a | b\\|c |\n| --- | --- |\n| 1 | x,"y" |\n|  | p\\|q<br>r |\n');
});

test("every lab tool is registered with a view, and the page escapes user data", () => {
  for (const id of ["color", "palette", "tokens", "table", "data-convert", "json-to-types"]) {
    assert.ok(
      TRANSFORMS.some((t) => t.id === id),
      id
    );
    assert.ok(TOOL_VIEWS[id], id);
  }
  const html = buildWorkbenchHtml({
    nonce: "n0nce",
    cspSource: "vscode-resource:",
    transforms: TRANSFORMS.map(({ id, label, group, hint, extra, generator }) => ({
      id,
      label,
      group,
      hint,
      extra,
      generator
    })),
    initialTool: "palette",
    initialInput: "</script><img src=x onerror=alert(1)>"
  });
  assert.ok(!html.includes("</script><img"));
  assert.match(
    html,
    /Content-Security-Policy" content="default-src 'none'; style-src vscode-resource: 'nonce-n0nce'; script-src 'nonce-n0nce';"/
  );
  assert.ok(!/innerHTML/.test(html.slice(html.indexOf("<script"))), "no innerHTML in the page script");
});
