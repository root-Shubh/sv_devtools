// Palette lab: parse a list of colours, check it for a purpose (categorical, sequential, diverging),
// suggest a fix, and export it. Pure functions, no VS Code imports.
//
// The categorical checks follow a published method: a lightness band, a chroma floor, adjacent-pair
// colour vision deficiency separation, a normal vision floor and contrast against the surface.

import {
  Rgb,
  CvdKind,
  parseColor,
  toHex,
  toHexAlpha,
  rgbToOklch,
  oklchToRgbFit,
  simulateCvd,
  deltaE,
  contrastRatio,
  contrastVerdicts,
  ContrastVerdicts
} from "./color";

export type Purpose = "categorical" | "sequential" | "diverging";
export type Mode = "light" | "dark";
export type Status = "pass" | "warn" | "fail" | "info";

export const MAX_COLORS = 40;
export const SURFACE: Record<Mode, string> = { light: "#ffffff", dark: "#1e1e1e" };

// Thresholds of the method.
export const BAND: Record<Mode, [number, number]> = { light: [0.43, 0.78], dark: [0.48, 0.7] };
export const CHROMA_FLOOR = 0.1;
export const CVD_TARGET = 8;
export const CVD_FLOOR = 6;
export const NORMAL_FLOOR = 15;
export const STEP_MIN_DL = 0.06;

export interface Entry {
  name?: string;
  color: Rgb;
  hex: string;
}

// ---- Parsing a pasted list ----

// Splits at commas, semicolons and spaces that are outside parentheses.
function tokenize(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of line) {
    if (ch === "(") depth++;
    if (ch === ")") depth = Math.max(0, depth - 1);
    if (depth === 0 && /[\s,;]/.test(ch)) {
      if (cur) out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

export function parsePalette(text: string): { entries: Entry[]; errors: string[] } {
  const entries: Entry[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]
      .replace(/\/\*.*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/, "")
      .trim();
    if (!line || line === "{" || line === "}" || /^:root\b/.test(line)) continue;
    line = line.replace(/[{}]/g, " ");
    const whole = parseColor(line.replace(/[;,]$/, ""));
    if (whole.ok) {
      entries.push({ color: whole.color, hex: toHexAlpha(whole.color) });
      continue;
    }
    let name: string | undefined;
    for (const tok of tokenize(line)) {
      if (/^(--|\$|@)?[A-Za-z_][\w-]*:$/.test(tok) || /^--[\w-]+$/.test(tok)) {
        name = tok.replace(/:$/, "");
        continue;
      }
      const inline = /^([A-Za-z_][\w-]*)[:=](.+)$/.exec(tok);
      const nm = inline ? inline[1] : name;
      const r = parseColor(inline ? inline[2] : tok);
      if (r.ok) {
        entries.push({ name: nm, color: r.color, hex: toHexAlpha(r.color) });
        name = undefined;
      } else {
        errors.push(`Line ${i + 1}: ${r.message}`);
      }
    }
    if (entries.length > MAX_COLORS) break;
  }
  if (entries.length > MAX_COLORS) {
    errors.push(`Only the first ${MAX_COLORS} colours are checked.`);
    entries.length = MAX_COLORS;
  }
  return { entries, errors };
}

// ---- Matrices ----

export type MatrixKind = "normal" | CvdKind;

function seen(c: Rgb, kind: MatrixKind): Rgb {
  return kind === "normal" ? c : simulateCvd(c, kind);
}

export function pairDeltaE(a: Rgb, b: Rgb, kind: MatrixKind): number {
  return deltaE(seen(a, kind), seen(b, kind));
}

export function deltaEMatrix(colors: Rgb[], kind: MatrixKind): number[][] {
  const s = colors.map((c) => seen(c, kind));
  return s.map((a) => s.map((b) => deltaE(a, b)));
}

// ---- Checks ----

export interface Check {
  id: string;
  label: string;
  status: Status;
  value: string; // short result, such as "worst 5.2"
  detail: string; // what the rule is and which pair or colour is the worst
}

const f1 = (n: number): string => n.toFixed(1);
const f2 = (n: number): string => n.toFixed(2);
const f3 = (n: number): string => n.toFixed(3);

const labelOf = (e: Entry[], i: number): string => `#${i + 1} ${e[i].name ? e[i].name + " " : ""}${toHex(e[i].color)}`;

function worstAdjacent(entries: Entry[], kind: MatrixKind): { value: number; i: number } | undefined {
  let best: { value: number; i: number } | undefined;
  for (let i = 0; i + 1 < entries.length; i++) {
    const d = pairDeltaE(entries[i].color, entries[i + 1].color, kind);
    if (!best || d < best.value) best = { value: d, i };
  }
  return best;
}

function circularSpread(hues: number[]): number {
  if (hues.length < 2) return 0;
  const s = hues.slice().sort((a, b) => a - b);
  let maxGap = s[0] + 360 - s[s.length - 1];
  for (let i = 1; i < s.length; i++) maxGap = Math.max(maxGap, s[i] - s[i - 1]);
  return 360 - maxGap;
}

function hueDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export interface Analysis {
  purpose: Purpose;
  mode: Mode;
  surface: string;
  checks: Check[];
  worst?: string; // the worst pair or colour, named
  overall: Status; // fail if any fail, else warn if any warn, else pass
}

function summarize(checks: Check[]): Status {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  return "pass";
}

export function analyzePalette(entries: Entry[], purpose: Purpose, mode: Mode, surfaceColor: Rgb): Analysis {
  const checks: Check[] = [];
  const lch = entries.map((e) => rgbToOklch(e.color));
  const n = entries.length;
  const surface = toHex(surfaceColor);
  let worst: string | undefined;
  const need2 = (id: string, label: string): Check => ({
    id,
    label,
    status: "info",
    value: "n/a",
    detail: "Needs at least two colours."
  });

  // Contrast against the surface applies to every purpose, but the rule differs for ramps.
  const ratios = entries.map((e) => contrastRatio(e.color, surfaceColor));

  if (purpose === "categorical") {
    const [lo, hi] = BAND[mode];
    const outside = lch
      .map((c, i) => ({ i, off: c.L < lo ? lo - c.L : c.L > hi ? c.L - hi : 0 }))
      .filter((x) => x.off > 0);
    checks.push({
      id: "band",
      label: "Lightness band",
      status: outside.length ? "fail" : "pass",
      value: outside.length ? `${outside.length} outside` : "all inside",
      detail: outside.length
        ? `OKLCH lightness must be ${lo} to ${hi} in ${mode} mode. Furthest out: ${labelOf(entries, outside.sort((a, b) => b.off - a.off)[0].i)} (L ${f2(lch[outside[0].i].L)}).`
        : `All colours have OKLCH lightness between ${lo} and ${hi}.`
    });
    const flat = lch.map((c, i) => ({ i, C: c.C })).filter((x) => x.C < CHROMA_FLOOR);
    checks.push({
      id: "chroma",
      label: "Chroma floor",
      status: flat.length ? "fail" : "pass",
      value: flat.length ? `${flat.length} too grey` : "all colourful",
      detail: flat.length
        ? `OKLCH chroma must be at least ${CHROMA_FLOOR}. Lowest: ${labelOf(entries, flat.sort((a, b) => a.C - b.C)[0].i)} (C ${f3(flat.sort((a, b) => a.C - b.C)[0].C)}).`
        : `All colours have OKLCH chroma of at least ${CHROMA_FLOOR}.`
    });
    for (const kind of ["protan", "deutan"] as const) {
      const w = worstAdjacent(entries, kind);
      const id = "cvd-" + kind;
      const label = `${kind === "protan" ? "Protan" : "Deutan"} separation`;
      if (!w) {
        checks.push(need2(id, label));
        continue;
      }
      const status: Status = w.value >= CVD_TARGET ? "pass" : w.value >= CVD_FLOOR ? "warn" : "fail";
      checks.push({
        id,
        label,
        status,
        value: `worst ${f1(w.value)}`,
        detail: `Adjacent colours need a Delta E of ${CVD_TARGET} or more (${CVD_FLOOR} to ${CVD_TARGET} only with labels or texture). Worst pair: ${labelOf(entries, w.i)} and ${labelOf(entries, w.i + 1)}.`
      });
      if (status !== "pass" && !worst)
        worst = `${labelOf(entries, w.i)} and ${labelOf(entries, w.i + 1)} (${kind} ${f1(w.value)})`;
    }
    const tri = worstAdjacent(entries, "tritan");
    checks.push(
      tri
        ? {
            id: "cvd-tritan",
            label: "Tritan separation (reported)",
            status: "info",
            value: `worst ${f1(tri.value)}`,
            detail: `Reported only. Worst pair: ${labelOf(entries, tri.i)} and ${labelOf(entries, tri.i + 1)}.`
          }
        : need2("cvd-tritan", "Tritan separation (reported)")
    );
    const nv = worstAdjacent(entries, "normal");
    if (!nv) checks.push(need2("normal", "Normal vision floor"));
    else {
      const status: Status = nv.value >= NORMAL_FLOOR ? "pass" : "fail";
      checks.push({
        id: "normal",
        label: "Normal vision floor",
        status,
        value: `worst ${f1(nv.value)}`,
        detail: `Adjacent colours need a Delta E of ${NORMAL_FLOOR} or more with normal vision. Worst pair: ${labelOf(entries, nv.i)} and ${labelOf(entries, nv.i + 1)}.`
      });
      if (status === "fail")
        worst = `${labelOf(entries, nv.i)} and ${labelOf(entries, nv.i + 1)} (normal ${f1(nv.value)})`;
    }
    const low = ratios.map((r, i) => ({ i, r })).filter((x) => x.r < 3);
    const lowest = ratios.map((r, i) => ({ i, r })).sort((a, b) => a.r - b.r)[0];
    checks.push({
      id: "contrast",
      label: "Contrast against the surface",
      status: low.length ? "warn" : "pass",
      value: lowest ? `lowest ${f2(lowest.r)}:1` : "n/a",
      detail: low.length
        ? `${low.length} colour${low.length > 1 ? "s are" : " is"} under 3:1 on ${surface}. Lowest: ${labelOf(entries, lowest.i)}. Show labels or a table with these marks.`
        : `Every colour is at least 3:1 on ${surface}.`
    });
    if (!worst && low.length) worst = `${labelOf(entries, lowest.i)} on ${surface} (${f2(lowest.r)}:1)`;
  } else {
    // Sequential and diverging ramps are judged on lightness steps, not on pair separation.
    const Ls = lch.map((c) => c.L);
    const dL = Ls.slice(1).map((l, i) => l - Ls[i]);
    if (purpose === "sequential") {
      const dir = Math.sign(Ls[n - 1] - Ls[0]) || 1;
      const bad = dL.findIndex((d) => d * dir <= 0);
      checks.push({
        id: "monotone",
        label: "Monotone lightness",
        status: n < 2 ? "info" : bad >= 0 ? "fail" : "pass",
        value: n < 2 ? "n/a" : bad >= 0 ? `breaks at #${bad + 2}` : dir > 0 ? "rising" : "falling",
        detail:
          n < 2
            ? "Needs at least two colours."
            : bad >= 0
              ? `Lightness must only move one way. It turns between ${labelOf(entries, bad)} and ${labelOf(entries, bad + 1)}.`
              : `Lightness only ${dir > 0 ? "rises" : "falls"} along the ramp.`
      });
      if (bad >= 0) worst = `${labelOf(entries, bad)} and ${labelOf(entries, bad + 1)}`;
      const small = dL.map((d, i) => ({ i, d: Math.abs(d) })).sort((a, b) => a.d - b.d)[0];
      checks.push({
        id: "steps",
        label: "Visible steps",
        status: n < 2 ? "info" : small.d >= STEP_MIN_DL ? "pass" : "fail",
        value: n < 2 ? "n/a" : `smallest ${f3(small.d)}`,
        detail:
          n < 2
            ? "Needs at least two colours."
            : `Neighbouring steps need a lightness difference of ${STEP_MIN_DL} or more. Smallest: ${labelOf(entries, small.i)} to ${labelOf(entries, small.i + 1)}.`
      });
      if (n >= 2 && small.d < STEP_MIN_DL && !worst)
        worst = `${labelOf(entries, small.i)} and ${labelOf(entries, small.i + 1)}`;
      const chromatic = lch.filter((c) => c.C >= 0.03).map((c) => c.h);
      const spread = circularSpread(chromatic);
      checks.push({
        id: "hue",
        label: "One hue",
        status: spread <= 40 ? "pass" : "warn",
        value: `spread ${Math.round(spread)} deg`,
        detail: "A sequential ramp keeps one hue. Hue spread across the coloured steps should stay within 40 degrees."
      });
    } else {
      const odd = n % 2 === 1 && n >= 3;
      const mid = (n - 1) / 2;
      checks.push({
        id: "midpoint",
        label: "Neutral midpoint",
        status: !odd ? "fail" : lch[mid].C < 0.04 ? "pass" : "fail",
        value: !odd ? "no midpoint" : `chroma ${f3(lch[mid].C)}`,
        detail: !odd
          ? "A diverging palette needs an odd number of colours (three or more) so one sits in the middle."
          : lch[mid].C < 0.04
            ? `The middle colour ${labelOf(entries, mid)} is neutral.`
            : `The middle colour ${labelOf(entries, mid)} should be neutral (chroma under 0.04).`
      });
      if (!odd || lch[mid].C >= 0.04) worst = odd ? labelOf(entries, mid) : "palette length";
      if (odd) {
        const armOk = (idx: number[]): boolean => {
          const l = idx.map((i) => Ls[i]);
          const dir = Math.sign(l[l.length - 1] - l[0]) || 1;
          return l.slice(1).every((v, k) => (v - l[k]) * dir > 0);
        };
        const left = Array.from({ length: mid + 1 }, (_, i) => i);
        const right = Array.from({ length: mid + 1 }, (_, i) => n - 1 - i);
        const mono = armOk(left) && armOk(right);
        const towardSame = Math.sign(Ls[mid] - Ls[0]) === Math.sign(Ls[mid] - Ls[n - 1]) && Ls[mid] !== Ls[0];
        checks.push({
          id: "arms",
          label: "Arms step evenly toward the middle",
          status: mono && towardSame ? "pass" : "fail",
          value: mono && towardSame ? "ok" : "uneven",
          detail:
            "Each arm must change lightness one way toward the neutral middle, and both ends sit on the same side of it."
        });
        const hueGap = hueDiff(lch[0].h, lch[n - 1].h);
        checks.push({
          id: "poles",
          label: "Two distinct hues",
          status: hueGap >= 60 ? "pass" : "fail",
          value: `${Math.round(hueGap)} deg apart`,
          detail: "The two ends need different hues, at least 60 degrees apart."
        });
        const dLs = dL.map((d) => Math.abs(d));
        const smallest = Math.min(...dLs);
        checks.push({
          id: "steps",
          label: "Visible steps",
          status: smallest >= STEP_MIN_DL * 0.8 ? "pass" : "fail",
          value: `smallest ${f3(smallest)}`,
          detail: `Neighbouring steps need a lightness difference of about ${STEP_MIN_DL} or more.`
        });
      }
    }
    // The strong end must reach 3:1; the weak end of a sequential ramp must stay visible (2:1).
    const strongest = Math.max(...ratios);
    const weakest = Math.min(...ratios);
    checks.push({
      id: "contrast",
      label: "Contrast against the surface",
      status: strongest < 3 ? "fail" : purpose === "sequential" && weakest < 2 ? "warn" : "pass",
      value: `${f2(weakest)}:1 weakest, ${f2(strongest)}:1 strongest`,
      detail:
        purpose === "sequential"
          ? "The strongest step should reach 3:1 on the surface and the weakest should stay visible (2:1 or more)."
          : "The strong ends should reach 3:1 on the surface. The neutral middle may sit close to the surface."
    });
  }
  return { purpose, mode, surface, checks, worst, overall: summarize(checks) };
}

// ---- Suggest a fix ----

export interface FixResult {
  changed: boolean;
  fixed: boolean; // all checks pass or only info remain
  palette: string[]; // hex values after the fix
  changes: { index: number; from: string; to: string }[];
  message: string;
  analysis: Analysis;
}

function withLch(c: Rgb, d: { L?: number; C?: number; h?: number }): Rgb {
  const l = rgbToOklch(c);
  return oklchToRgbFit({ L: d.L ?? l.L, C: d.C ?? l.C, h: d.h ?? l.h });
}

function pairScore(a: Rgb, b: Rgb): number {
  return Math.min(
    pairDeltaE(a, b, "protan") / CVD_TARGET,
    pairDeltaE(a, b, "deutan") / CVD_TARGET,
    pairDeltaE(a, b, "normal") / NORMAL_FLOOR
  );
}

function fixCategorical(entries: Entry[], mode: Mode, surface: Rgb): Rgb[] {
  const [lo, hi] = BAND[mode];
  const colors = entries.map((e) => ({ ...e.color, a: 1 }));
  const step = (c: Rgb, index: number): Rgb => {
    const l = rgbToOklch(c);
    const L0 = Math.min(hi, Math.max(lo, l.L));
    // Some hues cannot reach the chroma floor at every lightness, so look for a lightness that can.
    // A grey has no hue to keep, so give it one that is spread by position.
    const h = l.C < 0.02 ? (index * 137.5) % 360 : l.h;
    const target = Math.max(CHROMA_FLOOR + 0.006, l.C);
    let best = withLch(c, { L: L0, C: target, h });
    for (let d = 0.01; rgbToOklch(best).C < CHROMA_FLOOR + 0.002 && d <= hi - lo; d += 0.01) {
      for (const L of [L0 - d, L0 + d]) {
        if (L < lo || L > hi) continue;
        const cand = withLch(c, { L, C: target, h });
        if (rgbToOklch(cand).C > rgbToOklch(best).C) best = cand;
      }
    }
    return best;
  };
  for (let i = 0; i < colors.length; i++) colors[i] = step(colors[i], i);
  // Lift contrast against the surface by moving lightness away from it, inside the band.
  const surfaceDark =
    contrastRatio({ r: 0, g: 0, b: 0, a: 1 }, surface) > contrastRatio({ r: 255, g: 255, b: 255, a: 1 }, surface);
  for (let i = 0; i < colors.length; i++) {
    let guard = 0;
    while (contrastRatio(colors[i], surface) < 3 && guard++ < 30) {
      const l = rgbToOklch(colors[i]);
      const nextL = l.L + (surfaceDark ? -0.01 : 0.01);
      if (nextL < lo || nextL > hi) break;
      colors[i] = withLch(colors[i], { L: nextL });
    }
  }
  const score = (k: number): number => {
    let s = Infinity;
    if (k > 0) s = Math.min(s, pairScore(colors[k - 1], colors[k]));
    if (k + 1 < colors.length) s = Math.min(s, pairScore(colors[k], colors[k + 1]));
    return s;
  };
  const allowed = (c: Rgb): boolean => {
    const l = rgbToOklch(c);
    return l.L >= lo - 1e-3 && l.L <= hi + 1e-3 && l.C >= CHROMA_FLOOR + 0.001;
  };
  for (let round = 0; round < 80; round++) {
    let wi = -1;
    let ws = Infinity;
    for (let i = 0; i + 1 < colors.length; i++) {
      const s = pairScore(colors[i], colors[i + 1]);
      if (s < ws) {
        ws = s;
        wi = i;
      }
    }
    if (wi < 0 || ws >= 1) break;
    let best: { k: number; c: Rgb; s: number } | undefined;
    for (const k of [wi + 1, wi]) {
      const base = rgbToOklch(colors[k]);
      for (let dl = -0.24; dl <= 0.24001; dl += 0.02) {
        for (let dc = -0.06; dc <= 0.08001; dc += 0.02) {
          const cand = withLch(colors[k], { L: base.L + dl, C: Math.max(CHROMA_FLOOR, base.C + dc) });
          if (!allowed(cand)) continue;
          if (contrastRatio(cand, surface) < Math.min(3, contrastRatio(colors[k], surface))) continue;
          const old = colors[k];
          colors[k] = cand;
          const s = score(k);
          colors[k] = old;
          if (!best || s > best.s + 1e-9) best = { k, c: cand, s };
        }
      }
    }
    if (!best || best.s <= ws + 1e-6) break;
    colors[best.k] = best.c;
  }
  return colors;
}

function fixSequential(entries: Entry[], surface: Rgb): Rgb[] {
  const n = entries.length;
  const lch = entries.map((e) => rgbToOklch(e.color));
  const dir = lch[n - 1].L >= lch[0].L ? 1 : -1;
  const hue = lch[Math.floor(n / 2)].h;
  const chroma = Math.max(...lch.map((c) => c.C), 0.08);
  const need = STEP_MIN_DL * 1.15 * (n - 1);
  const lightSurface = rgbToOklch(surface).L > 0.5;
  const reaches = (L: number, ratio: number): boolean =>
    contrastRatio(oklchToRgbFit({ L, C: 0.04, h: hue }), surface) >= ratio;
  let hiL = Math.min(0.97, Math.max(lch[0].L, lch[n - 1].L));
  let loL = Math.max(0.08, Math.min(lch[0].L, lch[n - 1].L));
  if (lightSurface) {
    while (hiL > 0.3 && !reaches(hiL, 2.05)) hiL -= 0.005; // the pale end stays visible
    while (loL > 0.08 && !reaches(loL, 3.1)) loL -= 0.005; // the strong end reaches 3:1
    if (hiL - loL < need) loL = Math.max(0.08, hiL - need);
    if (hiL - loL < need) hiL = Math.min(0.97, loL + need);
  } else {
    while (loL < 0.9 && !reaches(loL, 2.05)) loL += 0.005;
    while (hiL < 0.97 && !reaches(hiL, 3.1)) hiL += 0.005;
    if (hiL - loL < need) hiL = Math.min(0.97, loL + need);
    if (hiL - loL < need) loL = Math.max(0.08, hiL - need);
  }
  const a = dir > 0 ? loL : hiL;
  const b = dir > 0 ? hiL : loL;
  return lch.map((c, i) => {
    const L = a + ((b - a) * i) / (n - 1);
    const t = Math.abs(i / (n - 1) - 0.5) * 2; // chroma eases off toward both ends
    return oklchToRgbFit({ L, C: Math.min(chroma, Math.max(c.C, 0.04)) * (1 - 0.35 * t), h: hue });
  });
}

function fixDiverging(entries: Entry[], mode: Mode): Rgb[] | undefined {
  const n = entries.length;
  if (n % 2 === 0 || n < 3) return undefined;
  const mid = (n - 1) / 2;
  const lch = entries.map((e) => rgbToOklch(e.color));
  const endL = (c: number): number => Math.min(0.72, Math.max(0.36, c));
  const midL = mode === "light" ? 0.94 : 0.3;
  const out: Rgb[] = [];
  for (let i = 0; i < n; i++) {
    if (i === mid) {
      out.push(oklchToRgbFit({ L: midL, C: 0, h: 0 }));
      continue;
    }
    const end = i < mid ? lch[0] : lch[n - 1];
    const t = i < mid ? i / mid : (n - 1 - i) / mid; // 0 at the end, 1 at the middle
    const L = endL(end.L) + (midL - endL(end.L)) * t;
    const C = Math.max(end.C, 0.1) * (1 - t * 0.9);
    out.push(oklchToRgbFit({ L, C, h: end.h }));
  }
  return out;
}

export function suggestFix(entries: Entry[], purpose: Purpose, mode: Mode, surface: Rgb): FixResult {
  const before = analyzePalette(entries, purpose, mode, surface);
  const none = (message: string): FixResult => ({
    changed: false,
    fixed: false,
    palette: entries.map((e) => toHex(e.color)),
    changes: [],
    message,
    analysis: before
  });
  if (entries.length === 0) return none("Add some colours first.");
  if (before.overall === "pass") return { ...none("Nothing to fix: every check passes."), fixed: true };
  let next: Rgb[] | undefined;
  if (purpose === "categorical") next = fixCategorical(entries, mode, surface);
  else if (purpose === "sequential") next = entries.length >= 2 ? fixSequential(entries, surface) : undefined;
  else next = fixDiverging(entries, mode);
  if (!next) {
    return none(
      purpose === "diverging"
        ? "Cannot fix this: a diverging palette needs an odd number of colours, three or more."
        : "Cannot fix this: add at least two colours."
    );
  }
  const fixedEntries: Entry[] = entries.map((e, i) => ({ ...e, color: next![i], hex: toHex(next![i]) }));
  const after = analyzePalette(fixedEntries, purpose, mode, surface);
  const changes = fixedEntries
    .map((e, i) => ({ index: i, from: toHex(entries[i].color), to: e.hex }))
    .filter((c) => c.from !== c.to);
  const ok = after.overall === "pass";
  const stillBad = after.checks.filter((c) => c.status === "fail" || c.status === "warn").map((c) => c.label);
  return {
    changed: changes.length > 0,
    fixed: ok,
    palette: fixedEntries.map((e) => e.hex),
    changes,
    message: ok
      ? `All checks pass after changing ${changes.length} colour${changes.length === 1 ? "" : "s"} (lightness and chroma only, hue kept).`
      : `Could not clear every check. Still ${after.overall === "fail" ? "failing" : "warning"}: ${stillBad.join(", ")}. ` +
        (purpose === "categorical"
          ? "Use fewer colours, reorder them so similar hues are not neighbours, or add labels."
          : "Try different end colours or fewer steps."),
    analysis: after
  };
}

// ---- Exports ----

export type ExportFormat = "css" | "json" | "ts" | "android" | "swift";

function slug(raw: string): string {
  return raw
    .replace(/^[-$@]+/, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function exportNames(entries: Entry[], purpose: Purpose): string[] {
  const used = new Set<string>();
  return entries.map((e, i) => {
    let base = (e.name ? slug(e.name) : "") || `${purpose}-${i + 1}`;
    if (/^\d/.test(base)) base = "c-" + base;
    let name = base;
    let k = 2;
    while (used.has(name)) name = `${base}-${k++}`;
    used.add(name);
    return name;
  });
}

const camel = (s: string): string => s.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function exportPalette(entries: Entry[], purpose: Purpose): Record<ExportFormat, string> {
  const names = exportNames(entries, purpose);
  const hexes = entries.map((e) => toHexAlpha(e.color));
  const css = `:root {\n${names.map((n, i) => `  --${n}: ${hexes[i]};`).join("\n")}\n}`;
  const json = JSON.stringify(Object.fromEntries(names.map((n, i) => [n, hexes[i]])), null, 2);
  const ts =
    `export const palette = {\n${names.map((n, i) => `  ${/^[A-Za-z_$][\w$]*$/.test(camel(n)) ? camel(n) : JSON.stringify(n)}: "${hexes[i]}"`).join(",\n")}\n} as const;\n\n` +
    `export type PaletteKey = keyof typeof palette;`;
  const android =
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n` +
    names
      .map((n, i) => {
        const c = entries[i].color;
        const a = Math.round(c.a * 255)
          .toString(16)
          .padStart(2, "0");
        const argb = c.a < 1 ? `#${a}${toHex(c).slice(1)}` : toHex(c);
        return `    <color name="${n.replace(/-/g, "_")}">${argb.toUpperCase().replace("#", "#")}</color>`;
      })
      .join("\n") +
    `\n</resources>`;
  const swift =
    `import SwiftUI\n\nextension Color {\n` +
    names
      .map((n, i) => {
        const c = entries[i].color;
        const v = (x: number): string => (Math.round((x / 255) * 1000) / 1000).toString();
        const id = camel(n).replace(/^[^A-Za-z_]/, "c$&");
        return `    static let ${id} = Color(red: ${v(c.r)}, green: ${v(c.g)}, blue: ${v(c.b)}${c.a < 1 ? `, opacity: ${Math.round(c.a * 1000) / 1000}` : ""})`;
      })
      .join("\n") +
    `\n}`;
  return { css, json, ts, android, swift };
}

// ---- Design token contrast pairs ----

export interface TokenPair {
  fg: string;
  bg: string;
  fgHex: string;
  bgHex: string;
  verdicts: ContrastVerdicts;
}

export interface TokenReport {
  tokens: { name: string; hex: string }[];
  pairs: TokenPair[];
  mode: "roles" | "all";
  errors: string[];
  truncated: boolean;
}

const FG_ROLE = /(^|[-_.])(fg|text|foreground|ink|icon|label|link|on|content)([-_.]|$)/i;
const BG_ROLE = /(^|[-_.])(bg|background|surface|canvas|paper|page|backdrop)([-_.]|$)/i;
const MAX_PAIRS = 300;

export function tokenContrast(text: string): TokenReport {
  const tokens: { name: string; hex: string; color: Rgb }[] = [];
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw
      .replace(/\/\*.*?\*\//g, "")
      .replace(/(^|\s)\/\/.*$/, "")
      .trim();
    if (!line || /^[{}]$/.test(line) || /^:root\b/.test(line)) return;
    const m = /^([-$@]*[A-Za-z_][\w.-]*)\s*[:=]\s*(.+?);?$/.exec(line.replace(/[{}]/g, ""));
    if (!m) {
      errors.push(`Line ${i + 1}: expected "--name: #hex".`);
      return;
    }
    const r = parseColor(m[2].replace(/;$/, ""));
    if (!r.ok) {
      errors.push(`Line ${i + 1}: ${r.message}`);
      return;
    }
    tokens.push({ name: m[1], hex: toHexAlpha(r.color), color: r.color });
  });
  const fgs = tokens.filter((t) => FG_ROLE.test(t.name) && !BG_ROLE.test(t.name));
  const bgs = tokens.filter((t) => BG_ROLE.test(t.name));
  const pairs: TokenPair[] = [];
  let mode: "roles" | "all" = "roles";
  let truncated = false;
  const add = (a: (typeof tokens)[number], b: (typeof tokens)[number]): void => {
    if (pairs.length >= MAX_PAIRS) {
      truncated = true;
      return;
    }
    pairs.push({
      fg: a.name,
      bg: b.name,
      fgHex: a.hex,
      bgHex: b.hex,
      verdicts: contrastVerdicts(contrastRatio(a.color, b.color))
    });
  };
  if (fgs.length && bgs.length) {
    for (const f of fgs) for (const b of bgs) add(f, b);
  } else {
    mode = "all";
    for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j < tokens.length; j++) add(tokens[i], tokens[j]);
  }
  pairs.sort((a, b) => a.verdicts.ratio - b.verdicts.ratio);
  return { tokens: tokens.map((t) => ({ name: t.name, hex: t.hex })), pairs, mode, errors, truncated };
}
