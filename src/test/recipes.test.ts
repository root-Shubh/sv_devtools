import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  BUILT_IN_RECIPES,
  MAX_NAME,
  MAX_RECIPES,
  MAX_STEPS,
  exportRecipe,
  parseRecipeJson,
  runRecipe,
  validateRecipe,
  MAX_PREVIEW
} from "../workbench/recipes";
import { ToolState, KeyValueStore } from "../state/toolState";
import { buildWorkbenchHtml } from "../workbench/html";
import { TRANSFORMS } from "../workbench/transforms";
import * as vm from "node:vm";

function memoryStore(): KeyValueStore {
  const data = new Map<string, unknown>();
  return {
    get: <T>(key: string, fallback: T) => (data.has(key) ? (data.get(key) as T) : fallback),
    update: async (key: string, value: unknown) => {
      data.set(key, value);
    }
  };
}

const step = (id: string, extra: object = {}) => ({ id, enabled: true, ...extra });
const NOW = new Date("2026-01-01T00:00:00Z");

test("the five built-in recipes are valid and give the expected results", () => {
  assert.equal(BUILT_IN_RECIPES.length, 5);
  for (const r of BUILT_IN_RECIPES) assert.ok(validateRecipe(r).ok, r.name);
  const by = (name: string) => BUILT_IN_RECIPES.find((r) => r.name === name)!;

  const token = [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from('{"sub":"7"}').toString("base64url"),
    "x"
  ].join(".");
  assert.deepEqual(JSON.parse(runRecipe(by("Decode JWT payload"), token, NOW).output), { sub: "7" });

  assert.equal(runRecipe(by("URL-decoded JSON pretty"), encodeURIComponent('{"a":1}'), NOW).output, '{\n  "a": 1\n}');

  const ts = runRecipe(
    by("Base64 JSON to TypeScript types"),
    Buffer.from('{"id":1,"name":"x"}').toString("base64"),
    NOW
  );
  assert.ok(ts.ok);
  assert.match(ts.output, /id: number/);

  assert.equal(runRecipe(by("Epoch to ISO"), "1700000000", NOW).output, "2023-11-14T22:13:20.000Z");
  assert.deepEqual(JSON.parse(runRecipe(by("Query string to JSON"), "a=1&b=2", NOW).output), { a: "1", b: "2" });
});

test("a recipe runs steps in order and records each intermediate output", () => {
  const r = validateRecipe({ name: "x", steps: [step("base64-decode"), step("uppercase"), step("sha256")] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const run = runRecipe(r.recipe, Buffer.from("abc").toString("base64"), NOW);
  assert.ok(run.ok);
  assert.deepEqual(
    run.steps.map((s) => s.output?.slice(0, 3)),
    ["abc", "ABC", "b5d"]
  );
  assert.ok(run.steps.every((s) => s.status === "ok" && s.ms >= 0 && s.chars! > 0));
  assert.ok(run.totalMs >= 0);
});

test("an error stops the chain, marks the failing step and leaves later steps unrun", () => {
  const r = validateRecipe({ name: "x", steps: [step("uppercase"), step("json-format"), step("sha256")] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const run = runRecipe(r.recipe, "not json", NOW);
  assert.equal(run.ok, false);
  assert.equal(run.failedAt, 1);
  assert.deepEqual(
    run.steps.map((s) => s.status),
    ["ok", "error", "not-run"]
  );
  assert.ok(run.steps[1].message);
  assert.equal(run.output, "NOT JSON"); // last good output
});

test("a disabled step passes its input through", () => {
  const r = validateRecipe({ name: "x", steps: [step("uppercase", { enabled: false }), step("reverse-lines")] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const run = runRecipe(r.recipe, "a\nb", NOW);
  assert.equal(run.steps[0].status, "skipped");
  assert.equal(run.output, "b\na");
});

test("per-step options and second inputs are used", () => {
  const r = validateRecipe({
    name: "x",
    steps: [step("json-format", { options: { indent: "4" } }), step("json-path", { extra: "$.a" })]
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  const run = runRecipe(r.recipe, '{"a":{"b":1}}', NOW);
  assert.equal(run.steps[0].output, '{\n    "a": {\n        "b": 1\n    }\n}');
  assert.ok(run.ok);
});

test("large intermediate outputs are cut for display but the final output is whole", () => {
  const r = validateRecipe({ name: "x", steps: [step("uppercase"), step("lowercase")] });
  assert.ok(r.ok);
  if (!r.ok) return;
  const big = "a".repeat(MAX_PREVIEW + 5000);
  const run = runRecipe(r.recipe, big, NOW);
  assert.equal(run.steps[0].output!.length, MAX_PREVIEW);
  assert.equal(run.steps[0].truncated, true);
  assert.equal(run.output.length, big.length);
});

test("validation refuses unknown ids, the recipe tool itself and bad shapes", () => {
  assert.equal(validateRecipe({ name: "x", steps: [step("rm-rf")] }).ok, false);
  assert.equal(validateRecipe({ name: "x", steps: [step("recipe")] }).ok, false);
  assert.equal(validateRecipe({ name: "", steps: [step("uppercase")] }).ok, false);
  assert.equal(validateRecipe({ name: "x".repeat(MAX_NAME + 1), steps: [step("uppercase")] }).ok, false);
  assert.equal(validateRecipe({ name: "x", steps: [] }).ok, false);
  assert.equal(validateRecipe({ name: "x" }).ok, false);
  assert.equal(validateRecipe([]).ok, false);
  assert.equal(validateRecipe(null).ok, false);
  assert.equal(validateRecipe({ name: "x", steps: Array(MAX_STEPS + 1).fill(step("uppercase")) }).ok, false);
  assert.equal(validateRecipe({ name: "x", steps: [{ id: 5 }] }).ok, false);
  const ok = validateRecipe({
    name: " ok ",
    steps: ["uppercase", { id: "lowercase", enabled: false, junk: 1, options: { a: 1, b: "s" } }]
  });
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.recipe.name, "ok");
    assert.deepEqual(ok.recipe.steps[1], { id: "lowercase", enabled: false, options: { b: "s" } });
    assert.ok(!("junk" in ok.recipe.steps[1]));
  }
});

test("export then import round-trips and import is validated", () => {
  const r = validateRecipe({
    name: "Round trip",
    steps: [step("url-decode"), step("json-format", { options: { indent: "tab" } })]
  });
  assert.ok(r.ok);
  if (!r.ok) return;
  const text = exportRecipe(r.recipe);
  assert.ok(text.includes('"format": "devtool-recipe"'));
  const back = parseRecipeJson(text);
  assert.ok(back.ok);
  if (back.ok) assert.deepEqual(back.recipe, r.recipe);
  assert.equal(parseRecipeJson("not json").ok, false);
  assert.equal(parseRecipeJson('{"format":"other","name":"a","steps":["uppercase"]}').ok, false);
  assert.equal(parseRecipeJson('{"name":"a","steps":["delete-everything"]}').ok, false);
  assert.equal(parseRecipeJson(" ".repeat(30_000)).ok, false);
  const bad = parseRecipeJson('{"name":"a","steps":["uppercase","nope"]}');
  assert.ok(!bad.ok && /Step 2.*nope/.test(bad.message));
});

test("saved recipes persist, replace by name, rename, delete and respect the cap", async () => {
  const s = new ToolState(memoryStore());
  assert.deepEqual(s.getRecipes(), []);
  assert.deepEqual(await s.saveRecipe({ name: "Mine", steps: [step("uppercase")] }), { ok: true });
  assert.deepEqual(await s.saveRecipe({ name: "mine", steps: [step("lowercase")] }), { ok: true });
  assert.equal(s.getRecipes().length, 1);
  assert.equal(s.getRecipes()[0].steps[0].id, "lowercase");

  assert.equal((await s.saveRecipe({ name: "Bad", steps: [step("nope")] })).ok, false);
  const builtIn = await s.saveRecipe({ name: "epoch to iso", steps: [step("uppercase")] });
  assert.ok(!builtIn.ok && /built-in/.test(builtIn.message));

  assert.deepEqual(await s.renameRecipe("mine", "Other"), { ok: true });
  assert.deepEqual(
    s.getRecipes().map((r) => r.name),
    ["Other"]
  );
  assert.equal((await s.renameRecipe("missing", "x")).ok, false);
  await s.saveRecipe({ name: "Second", steps: [step("uppercase")] });
  assert.equal((await s.renameRecipe("Second", "other")).ok, false);
  assert.equal((await s.renameRecipe("Second", "Epoch to ISO")).ok, false);

  await s.deleteRecipe("Other");
  assert.deepEqual(
    s.getRecipes().map((r) => r.name),
    ["Second"]
  );

  const full = new ToolState(memoryStore());
  for (let i = 0; i < MAX_RECIPES; i++)
    assert.ok((await full.saveRecipe({ name: `r${i}`, steps: [step("uppercase")] })).ok);
  assert.equal((await full.saveRecipe({ name: "one too many", steps: [step("uppercase")] })).ok, false);
  assert.ok((await full.saveRecipe({ name: "r0", steps: [step("lowercase")] })).ok); // replacing is still allowed
  assert.equal(full.getRecipes().length, MAX_RECIPES);
});

test("stored recipes that no longer validate are dropped, and reset keeps recipes", async () => {
  const store = memoryStore();
  await store.update("devtool.toolbox.recipes", [
    { name: "good", steps: [{ id: "uppercase", enabled: true }] },
    { name: "stale", steps: [{ id: "removed-transform", enabled: true }] },
    "garbage"
  ]);
  const s = new ToolState(store);
  assert.deepEqual(
    s.getRecipes().map((r) => r.name),
    ["good"]
  );
  await s.reset();
  assert.equal(s.getRecipes().length, 1);
});

// ---- The page ----

const page = (extra: object = {}) =>
  buildWorkbenchHtml({
    nonce: "n0nce",
    cspSource: "vscode-resource:",
    transforms: TRANSFORMS.map((t) => ({ id: t.id, label: t.label, group: t.group, hint: t.hint, extra: t.extra })),
    initialInput: "hi",
    recipes: {
      saved: [{ name: "</script><b>", steps: [{ id: "uppercase", enabled: true }] }],
      builtIn: BUILT_IN_RECIPES
    },
    ...extra
  });

test("the page script still parses and escapes recipe names", () => {
  const html = page();
  const script = /<script nonce="n0nce">([\s\S]*)<\/script>/.exec(html)?.[1] ?? "";
  assert.doesNotThrow(() => new vm.Script(script));
  assert.equal([...html.matchAll(/<\/script>/g)].length, 1);
  assert.ok(!html.includes("<b>"));
});

test("the page has the suggestion strip, the Magic group and no network access", () => {
  const html = page();
  assert.match(html, /id="hint"/);
  assert.match(html, /<optgroup label="Magic">/);
  assert.match(html, /paste anything to detect it/);
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  assert.doesNotMatch(csp, /https?:|connect-src|unsafe/);
  assert.doesNotMatch(html, /\b(fetch|XMLHttpRequest|WebSocket)\b/);
});
