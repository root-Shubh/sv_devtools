import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  parseColor,
  contrastRatio,
  contrastVerdicts,
  rgbToOklab,
  rgbToOklch,
  oklchToRgbFit,
  deltaE,
  simulateCvd,
  formatColor,
  nearestName,
  rampOf,
  toHex,
  COLOR_NAMES,
  Rgb
} from "../lab/color";

const c = (s: string): Rgb => {
  const r = parseColor(s);
  assert.equal(r.ok, true, s);
  if (!r.ok) throw new Error("unreachable");
  return r.color;
};
const near = (a: number, b: number, tol: number, msg?: string): void =>
  assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} expected ${b} +- ${tol}, got ${a}`);

test("parses hex, rgb, hsl, hsv, oklch and names to the same colour", () => {
  assert.equal(toHex(c("#1f6feb")), "#1f6feb");
  assert.equal(toHex(c("1F6FEB")), "#1f6feb");
  assert.equal(toHex(c("#f00")), "#ff0000");
  assert.equal(toHex(c("rgb(31, 111, 235)")), "#1f6feb");
  assert.equal(toHex(c("rgb(31 111 235 / 50%)")), "#1f6feb");
  assert.equal(c("rgb(31 111 235 / 50%)").a, 0.5);
  assert.equal(toHex(c("rgb(100% 0% 0%)")), "#ff0000");
  assert.equal(toHex(c("hsl(0 100% 50%)")), "#ff0000");
  assert.equal(toHex(c("hsl(120deg, 100%, 25%)")), "#008000");
  assert.equal(toHex(c("hsv(240 100% 100%)")), "#0000ff");
  assert.equal(toHex(c("tomato")), "#ff6347");
  assert.equal(toHex(c("Grey")), "#808080");
  assert.equal(toHex(c("oklch(0.628 0.2577 29.23)")), "#ff0000");
  assert.equal(c("#ff000080").a.toFixed(2), "0.50");
});

test("reports unreadable colours with a message", () => {
  for (const bad of ["", "nope", "#12", "rgb(1 2)", "hsl(a b c)", "wibble(1 2 3)"]) {
    const r = parseColor(bad);
    assert.equal(r.ok, false, bad);
    if (!r.ok) assert.ok(r.message.length > 5);
  }
});

test("has the CSS named colours (141 spellings plus their grey aliases make 148)", () => {
  assert.equal(COLOR_NAMES.length, 141);
  assert.equal(new Set(COLOR_NAMES.map((n) => n.name)).size, 141);
  assert.equal(toHex(c("darkslategrey")), "#2f4f4f");
});

test("WCAG contrast golden values", () => {
  near(contrastRatio(c("#000"), c("#fff")), 21, 1e-9);
  near(contrastRatio(c("#fff"), c("#fff")), 1, 1e-9);
  near(contrastRatio(c("#767676"), c("#fff")), 4.54, 0.01);
  near(contrastRatio(c("#777777"), c("#fff")), 4.48, 0.01);
  near(contrastRatio(c("#0000ff"), c("#fff")), 8.59, 0.01);
  assert.equal(contrastVerdicts(4.54).aaText, true);
  assert.equal(contrastVerdicts(4.499).aaText, false);
  assert.equal(contrastVerdicts(4.499).aaLarge, true);
  assert.equal(contrastVerdicts(2.99).ui, false);
  assert.equal(contrastVerdicts(7).aaaText, true);
});

test("OKLab and OKLCH golden values", () => {
  const w = rgbToOklab(c("#fff"));
  near(w.L, 1, 1e-4);
  near(w.a, 0, 1e-4);
  near(w.b, 0, 1e-4);
  const red = rgbToOklch(c("#f00"));
  near(red.L, 0.628, 0.001);
  near(red.C, 0.2577, 0.001);
  near(red.h, 29.23, 0.1);
  const blue = rgbToOklch(c("#00f"));
  near(blue.L, 0.452, 0.001);
  near(blue.C, 0.3132, 0.001);
  near(blue.h, 264.05, 0.1);
  const green = rgbToOklch(c("#00ff00"));
  near(green.L, 0.8664, 0.001);
  near(green.h, 142.5, 0.1);
  near(rgbToOklab(c("#000")).L, 0, 1e-6);
});

test("Delta E in OKLab times 100", () => {
  near(deltaE(c("#000"), c("#fff")), 100, 0.01);
  near(deltaE(c("#123456"), c("#123456")), 0, 1e-9);
  assert.ok(deltaE(c("#ff0000"), c("#00ff00")) > 40);
});

test("out of gamut OKLCH is fitted by lowering chroma, keeping lightness and hue", () => {
  const fit = oklchToRgbFit({ L: 0.9, C: 0.35, h: 200 });
  const back = rgbToOklch(fit);
  near(back.L, 0.9, 0.02);
  assert.ok(back.C < 0.35);
});

test("colour vision simulation: greys are untouched, red under protan matches the Machado matrix", () => {
  for (const kind of ["protan", "deutan", "tritan"] as const) {
    const g = simulateCvd(c("#808080"), kind);
    near(g.r, 128, 1);
    near(g.g, 128, 1);
    near(g.b, 128, 1);
  }
  const p = simulateCvd(c("#ff0000"), "protan");
  near(p.r, 109, 2);
  near(p.g, 95, 2);
  near(p.b, 0, 1);
  const m = simulateCvd(c("#ff0000"), "mono");
  near(m.r, m.g, 0.01);
  near(m.g, m.b, 0.01);
  // Red and green collapse together for red-green deficiencies and stay far apart for normal vision.
  const normal = deltaE(c("#ff0000"), c("#00a000"));
  const sim = deltaE(simulateCvd(c("#ff0000"), "deutan"), simulateCvd(c("#00a000"), "deutan"));
  assert.ok(sim < normal / 2, `${sim} vs ${normal}`);
});

test("formats a colour in every notation", () => {
  const f = formatColor(c("#ff0000"));
  assert.equal(f.hex, "#ff0000");
  assert.equal(f.rgb, "rgb(255 0 0)");
  assert.equal(f.hsl, "hsl(0 100% 50%)");
  assert.equal(f.hsv, "hsv(0 100% 100%)");
  assert.match(f.oklch, /^oklch\(0\.628 0\.2577 29\.2\)$/);
  assert.equal(f.luminance, "0.2126");
  assert.equal(formatColor(c("rgb(0 0 0 / 0.5)")).hex, "#00000080");
});

test("nearest named colour", () => {
  assert.deepEqual({ n: nearestName(c("#ff6347")).name, e: nearestName(c("#ff6347")).exact }, { n: "tomato", e: true });
  const n = nearestName(c("#ff6445"));
  assert.equal(n.name, "tomato");
  assert.equal(n.exact, false);
});

test("tints and shades ramp: eleven steps, light to dark, one base", () => {
  const ramp = rampOf(c("#1f6feb"));
  assert.equal(ramp.length, 11);
  assert.equal(ramp.filter((r) => r.isBase).length, 1);
  const L = ramp.map((r) => rgbToOklch(c(r.hex)).L);
  for (let i = 1; i < L.length; i++) assert.ok(L[i] < L[i - 1], "lightness falls");
});
