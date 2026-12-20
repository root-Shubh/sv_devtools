import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  parsePalette,
  analyzePalette,
  suggestFix,
  exportPalette,
  deltaEMatrix,
  tokenContrast,
  Purpose,
  Mode
} from "../lab/palette";
import { parseColor, Rgb } from "../lab/color";

const col = (s: string): Rgb => {
  const r = parseColor(s);
  if (!r.ok) throw new Error(s);
  return r.color;
};
const WHITE = col("#fff");
const DARK = col("#1e1e1e");
const run = (
  text: string,
  purpose: Purpose = "categorical",
  mode: Mode = "light",
  surface = mode === "light" ? WHITE : DARK
) => analyzePalette(parsePalette(text).entries, purpose, mode, surface);
const status = (a: ReturnType<typeof run>, id: string): string =>
  a.checks.find((c) => c.id === id)?.status ?? "missing";

const REFERENCE = "#257de0,#f47230,#00b894,#f2a600,#ee7fac,#008a17,#6a4ce2,#ec4647";

test("parses lists, one per line, comma separated, CSS variables and functions", () => {
  assert.equal(parsePalette("#fff, #000\nred").entries.length, 3);
  const css = parsePalette(":root {\n  --brand: #1f6feb;\n  --accent: rgb(255, 0, 0); /* hot */\n}");
  assert.deepEqual(
    css.entries.map((e) => [e.name, e.hex]),
    [
      ["--brand", "#1f6feb"],
      ["--accent", "#ff0000"]
    ]
  );
  const mixed = parsePalette("#fff nope #000");
  assert.equal(mixed.entries.length, 2);
  assert.equal(mixed.errors.length, 1);
  assert.equal(parsePalette("hsl(210 50% 40%), oklch(0.6 0.15 30)").entries.length, 2);
});

test("caps the palette size", () => {
  const many = Array.from({ length: 60 }, (_, i) => `#${(i * 4000 + 100000).toString(16).padStart(6, "0")}`).join(",");
  const r = parsePalette(many);
  assert.equal(r.entries.length, 40);
  assert.ok(r.errors.some((e) => /first 40/.test(e)));
});

test("a good categorical palette passes separation checks; yellow on white warns on contrast", () => {
  const a = run(REFERENCE);
  for (const id of ["band", "chroma", "cvd-protan", "cvd-deutan", "normal"]) assert.equal(status(a, id), "pass", id);
  assert.equal(status(a, "cvd-tritan"), "info");
  assert.equal(status(a, "contrast"), "warn");
  assert.equal(a.overall, "warn");
  assert.match(a.worst ?? "", /#f2a600/);
});

test("lightness band, chroma floor and normal vision floor fail with the worst colour named", () => {
  const a = run("#ffffff,#999999,#ff0000,#fe0101");
  assert.equal(status(a, "band"), "fail");
  assert.equal(status(a, "chroma"), "fail");
  assert.equal(status(a, "normal"), "fail");
  assert.equal(a.overall, "fail");
  assert.match(a.checks.find((c) => c.id === "normal")?.detail ?? "", /#3 #ff0000 and #4 #fe0101/);
});

test("red and green collapse under deutan simulation", () => {
  const a = run("#d62728,#2ca02c");
  assert.notEqual(status(a, "cvd-deutan"), "pass");
  assert.equal(status(a, "normal"), "pass");
});

test("dark mode uses its own band", () => {
  const light = run("#8ec5ff,#ffb347", "categorical", "light");
  const dark = run("#8ec5ff,#ffb347", "categorical", "dark");
  assert.equal(status(light, "band"), "fail"); // too light for a white surface band
  assert.equal(status(dark, "band"), "fail");
  assert.equal(status(run("#4f9cf0", "categorical", "dark"), "band"), "pass");
});

test("one colour is checked without pair rules", () => {
  const a = run("#257de0");
  assert.equal(status(a, "cvd-protan"), "info");
  assert.equal(status(a, "normal"), "info");
});

test("sequential: monotone lightness and visible steps", () => {
  const good = run("#dbe9fb,#a9c9f5,#6ea0ea,#3b6fd0,#1b3f90", "sequential");
  assert.equal(status(good, "monotone"), "pass");
  assert.equal(status(good, "steps"), "pass");
  assert.equal(status(good, "hue"), "pass");
  const bad = run("#dbe9fb,#3b6fd0,#a9c9f5,#1b3f90", "sequential");
  assert.equal(status(bad, "monotone"), "fail");
  const flat = run("#3b6fd0,#3c70d1,#3d71d2", "sequential");
  assert.equal(status(flat, "steps"), "fail");
});

test("diverging needs a neutral midpoint, an odd count and two hues", () => {
  const good = run("#b2182b,#ef8a62,#fddbc7,#f7f7f7,#d1e5f0,#67a9cf,#2166ac", "diverging");
  for (const id of ["midpoint", "arms", "poles", "steps"]) assert.equal(status(good, id), "pass", id);
  assert.equal(status(run("#b2182b,#2166ac", "diverging"), "midpoint"), "fail");
  assert.equal(status(run("#b2182b,#ef8a62,#ff0000,#67a9cf,#2166ac", "diverging"), "midpoint"), "fail");
});

test("delta E matrix is symmetric with a zero diagonal and bigger for red and green than under deutan", () => {
  const colors = parsePalette("#d62728,#2ca02c,#1f77b4").entries.map((e) => e.color);
  const m = deltaEMatrix(colors, "normal");
  assert.equal(m.length, 3);
  for (let i = 0; i < 3; i++) {
    assert.equal(m[i][i], 0);
    for (let j = 0; j < 3; j++) assert.ok(Math.abs(m[i][j] - m[j][i]) < 1e-9);
  }
  assert.ok(deltaEMatrix(colors, "deutan")[0][1] < m[0][1] / 2);
});

test("suggest fix repairs a failing categorical palette and keeps hues", () => {
  const entries = parsePalette("#ff0000,#ee1100,#00ff00,#0000ff,#999999").entries;
  const fix = suggestFix(entries, "categorical", "light", WHITE);
  assert.equal(fix.fixed, true, fix.message);
  assert.ok(fix.changes.length > 0);
  assert.equal(fix.palette.length, 5);
  assert.equal(fix.analysis.overall, "pass");
  assert.equal(fix.palette[0], "#ff0000"); // already fine, untouched
});

test("suggest fix reports when nothing is needed and when it cannot help", () => {
  const ok = suggestFix(parsePalette("#257de0,#008a17,#6a4ce2").entries, "categorical", "light", WHITE);
  assert.equal(ok.changed, false);
  assert.equal(ok.fixed, true);
  const even = suggestFix(parsePalette("#b2182b,#2166ac").entries, "diverging", "light", WHITE);
  assert.equal(even.fixed, false);
  assert.match(even.message, /odd number/);
  const empty = suggestFix([], "categorical", "light", WHITE);
  assert.equal(empty.fixed, false);
});

test("suggest fix repairs sequential and diverging ramps", () => {
  const seq = suggestFix(parsePalette("#cfe3fa,#a9c9f5,#b0c0f0,#3b6fd0,#1b3f90").entries, "sequential", "light", WHITE);
  assert.equal(seq.fixed, true, seq.message);
  const dv = suggestFix(parsePalette("#b2182b,#ef8a62,#ff0000,#67a9cf,#2166ac").entries, "diverging", "light", WHITE);
  assert.equal(dv.fixed, true, dv.message);
});

test("exports to CSS, JSON, TypeScript, Android and Swift", () => {
  const e = parsePalette("--brand-blue: #1f6feb\n--accent: #ff0000\n#00ff0080").entries;
  const x = exportPalette(e, "categorical");
  assert.equal(x.css, ":root {\n  --brand-blue: #1f6feb;\n  --accent: #ff0000;\n  --categorical-3: #00ff0080;\n}");
  assert.deepEqual(JSON.parse(x.json), { "brand-blue": "#1f6feb", accent: "#ff0000", "categorical-3": "#00ff0080" });
  assert.match(x.ts, /brandBlue: "#1f6feb"/);
  assert.match(x.ts, /categorical3: "#00ff0080"/);
  assert.match(x.android, /<color name="brand_blue">#1F6FEB<\/color>/);
  assert.match(x.android, /<color name="categorical_3">#8000FF00<\/color>/);
  assert.match(x.swift, /static let brandBlue = Color\(red: 0\.122, green: 0\.435, blue: 0\.922\)/);
  assert.match(x.swift, /opacity: 0\.502/);
});

test("export names are unique", () => {
  const x = exportPalette(parsePalette("--a: #fff\n--a: #000").entries, "categorical");
  assert.equal(Object.keys(JSON.parse(x.json)).join(), "a,a-2");
});

test("token contrast pairs use roles and give verdicts", () => {
  const r = tokenContrast("--text: #111111\n--text-muted: #999999\n--surface: #ffffff\n--bg-alt: #f0f0f0");
  assert.equal(r.mode, "roles");
  assert.equal(r.pairs.length, 4);
  const muted = r.pairs.find((p) => p.fg === "--text-muted" && p.bg === "--surface");
  assert.ok(muted);
  assert.equal(muted?.verdicts.aaText, false);
  assert.equal(muted?.verdicts.ui, false);
  const body = r.pairs.find((p) => p.fg === "--text" && p.bg === "--surface");
  assert.equal(body?.verdicts.aaaText, true);
  assert.ok(r.pairs[0].verdicts.ratio <= r.pairs[r.pairs.length - 1].verdicts.ratio, "worst first");
});

test("token contrast falls back to all pairs and reports bad lines", () => {
  const r = tokenContrast("--one: #000\n--two: #fff\n--three: #888\nnonsense\n--bad: zzz");
  assert.equal(r.mode, "all");
  assert.equal(r.pairs.length, 3);
  assert.equal(r.errors.length, 2);
  assert.equal(Math.round(r.pairs[r.pairs.length - 1].verdicts.ratio), 21);
});
