import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildWorkbenchHtml, jsonForScript } from "../workbench/html";
import * as vm from "node:vm";
import { TRANSFORMS } from "../workbench/transforms";
import { TOOL_VIEWS } from "../workbench/registry";

const page = (initialInput = "hello") =>
  buildWorkbenchHtml({
    nonce: "abc123",
    cspSource: "vscode-resource:",
    transforms: TRANSFORMS.map((t) => ({ id: t.id, label: t.label, group: t.group })),
    initialInput
  });

test("the page sets a strict content security policy with the nonce", () => {
  const html = page();
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-abc123'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
});

test("scripts and styles carry the nonce", () => {
  const html = page();
  assert.equal([...html.matchAll(/nonce="abc123"/g)].length, 2);
});

test("the panel supports forced colours and reduced motion", () => {
  const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(page())?.[1] ?? "";
  assert.match(style, /@media \(forced-colors: active\)/);
  assert.match(style, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(style, /:focus-visible/);
});

test("every transform appears in the tool picker, grouped", () => {
  const html = page();
  for (const t of TRANSFORMS) assert.ok(html.includes(`value="${t.id}"`), t.id);
  assert.match(html, /<optgroup label="Encode">/);
});

test("colours come from theme variables, with one fixed accent", () => {
  const html = page();
  const style = /<style[^>]*>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? "";
  assert.deepEqual(style.match(/#[0-9a-fA-F]{3,8}\b/g), ["#6e56ff"]);
  assert.match(style, /--tb-accent-base: #6e56ff;/);
  assert.doesNotMatch(style, /\b(rgb|hsl)a?\(/);
  assert.match(style, /var\(--vscode-editor-background\)/);
});

test("input that looks like markup cannot close the script block", () => {
  const html = page("</script><img src=x onerror=alert(1)>");
  assert.equal([...html.matchAll(/<\/script>/g)].length, 1);
  assert.ok(!html.includes("<img src=x"));
});

test("jsonForScript escapes angle brackets and ampersands", () => {
  assert.equal(jsonForScript("<&>"), '"\\u003c\\u0026\\u003e"');
  assert.equal(JSON.parse(jsonForScript("a</b>&c")), "a</b>&c");
});

const script = (html: string) => /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";

test("the page script is valid JavaScript", () => {
  assert.doesNotThrow(() => new vm.Script(script(page("x")), { filename: "toolbox.js" }));
});

test("the page script embeds the tested search and time functions", () => {
  const js = script(page());
  for (const name of ["fuzzyScore", "rankTools", "relativeTime"]) assert.ok(js.includes(`function ${name}(`), name);
});

test("the page has a renderer for each result kind the registry declares", () => {
  const js = script(page());
  const renderers: Record<string, string> = {
    json: "showJson(",
    jwt: "showJwt(",
    diff: "showDiff(",
    jsondiff: "showJsonDiff(",
    timestamp: "showTimestamp(",
    chips: "showChips(",
    magic: "showMagic(",
    recipe: "renderRecipe(",
    color: "showColor(",
    palette: "showPalette(",
    tokens: "showTokens(",
    table: "showTable(",
    bytes: "showBytes("
  };
  for (const kind of new Set(Object.values(TOOL_VIEWS).map((v) => v.result))) {
    if (kind === "text") continue; // plain text is the fallback and needs no dispatch
    // The recipe builder is drawn from its own message, not from a transform result.
    if (kind !== "recipe") assert.ok(js.includes(`v.kind === '${kind}'`), `${kind} is not dispatched`);
    assert.ok(js.includes(renderers[kind]), `${kind} has no renderer`);
  }
});

test("each tool reaches the page with its result kind and options", () => {
  const js = script(page());
  const meta = JSON.parse(/var DATA = (.*);\n/.exec(js)?.[1] ?? "{}") as {
    meta: { id: string; result: string; options?: unknown[] }[];
  };
  assert.equal(meta.meta.length, TRANSFORMS.length);
  assert.equal(meta.meta.find((t) => t.id === "jwt-decode")?.result, "jwt");
  assert.equal(meta.meta.find((t) => t.id === "json-format")?.options?.length, 1);
  assert.equal(meta.meta.find((t) => t.id === "sort-lines")?.result, "text");
});

test("the shell has the command bar, rail, tool views and status footer", () => {
  const html = page();
  for (const part of [
    'role="dialog"',
    'role="combobox"',
    'role="listbox"',
    'id="finder"',
    'class="rail"',
    'id="options"',
    'id="result"',
    'class="foot"',
    'id="fav"'
  ])
    assert.ok(html.includes(part), part);
  assert.match(html, /<kbd>Ctrl K<\/kbd>/);
});

test("the page loads nothing from outside", () => {
  const html = page();
  assert.doesNotMatch(html, /<(link|img|iframe)\b/i);
  assert.doesNotMatch(html, /\bsrc=/i);
  // The only URL in the page is the SVG namespace identifier, which is not fetched.
  assert.deepEqual([...new Set(html.match(/https?:\/\/[^"']*/g))], ["http://www.w3.org/2000/svg"]);
  assert.doesNotMatch(script(html), /innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function/);
});

test("favourites, recent tools and the starting tool reach the page as data", () => {
  const html = buildWorkbenchHtml({
    nonce: "abc123",
    cspSource: "vscode-resource:",
    transforms: TRANSFORMS.map((t) => ({ id: t.id, label: t.label, group: t.group })),
    initialInput: "</script>",
    initialTool: "jwt-decode",
    favorites: ["sha256"],
    recent: ["uuid"]
  });
  const data = JSON.parse(/var DATA = (.*);\n/.exec(script(html))?.[1] ?? "{}") as Record<string, unknown>;
  assert.equal(data.initialTool, "jwt-decode");
  assert.deepEqual(data.favorites, ["sha256"]);
  assert.deepEqual(data.recent, ["uuid"]);
  assert.equal(data.initialInput, "</script>");
});

test("tool labels cannot inject markup into the tool picker", () => {
  const html = buildWorkbenchHtml({
    nonce: "abc123",
    cspSource: "vscode-resource:",
    transforms: [{ id: 'x"><script>1</script>', label: "<b>bold</b>", group: "<i>g</i>" }],
    initialInput: ""
  });
  assert.ok(!html.includes("<b>bold</b>"));
  assert.ok(!html.includes("<i>g</i>"));
  assert.equal([...html.matchAll(/<script/g)].length, 1);
});
