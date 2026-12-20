// Colour maths for the Color tool and the Palette lab. Pure functions, no VS Code imports.
// Written from the public formulas: WCAG 2 relative luminance and contrast, sRGB to OKLab and OKLCH
// (Bjorn Ottosson), Delta E as Euclidean distance in OKLab (times 100) and the Machado, Oliveira and
// Fernandes (2009) colour vision deficiency matrices at severity 1.0.

export interface Rgb {
  r: number; // 0..255, not necessarily integers
  g: number;
  b: number;
  a: number; // 0..1
}

export interface Oklab {
  L: number;
  a: number;
  b: number;
}

export interface Oklch {
  L: number;
  C: number;
  h: number; // degrees, 0..360
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

// ---- Named colours (CSS Color Module Level 4) ----

const NAMES_SRC =
  "aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 " +
  "black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 " +
  "cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc " +
  "crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 " +
  "darkgreen:006400 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 " +
  "darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b " +
  "darkslategray:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff " +
  "dimgray:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff " +
  "gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 " +
  "greenyellow:adff2f honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 " +
  "khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 " +
  "lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 " +
  "lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 " +
  "lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff " +
  "maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db " +
  "mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc " +
  "mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 " +
  "navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 " +
  "orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee " +
  "palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd " +
  "powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 " +
  "saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d " +
  "silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 snow:fffafa springgreen:00ff7f " +
  "steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee " +
  "wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32";

export const COLOR_NAMES: ReadonlyArray<{ name: string; hex: string }> = NAMES_SRC.split(" ").map((p) => {
  const [name, hex] = p.split(":");
  return { name, hex: "#" + hex };
});

const NAME_MAP: Record<string, string> = Object.fromEntries(COLOR_NAMES.map((n) => [n.name, n.hex]));
for (const n of COLOR_NAMES) if (n.name.includes("gray")) NAME_MAP[n.name.replace("gray", "grey")] = n.hex;

// ---- Parsing ----

export type ParseResult = { ok: true; color: Rgb } | { ok: false; message: string };

const NUM = "[-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[-+]?\\d+)?";

function parseHex(s: string): Rgb | undefined {
  const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s);
  if (!m) return undefined;
  let h = m[1];
  if (h.length <= 4) h = h.replace(/./g, (c) => c + c);
  const n = (i: number): number => parseInt(h.slice(i, i + 2), 16);
  return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? n(6) / 255 : 1 };
}

// A channel: "50%" or a plain number (scaled by `scale` when it is a percentage).
function channel(token: string, scale: number): number | undefined {
  const t = token.trim();
  if (new RegExp("^" + NUM + "%$", "i").test(t)) return (parseFloat(t) / 100) * scale;
  if (new RegExp("^" + NUM + "$", "i").test(t)) return parseFloat(t);
  return undefined;
}

function hueOf(token: string): number | undefined {
  const m = new RegExp("^(" + NUM + ")(deg|turn|grad|rad)?$", "i").exec(token.trim());
  if (!m) return undefined;
  const v = parseFloat(m[1]);
  const unit = (m[2] ?? "deg").toLowerCase();
  const deg = unit === "turn" ? v * 360 : unit === "grad" ? v * 0.9 : unit === "rad" ? (v * 180) / Math.PI : v;
  return ((deg % 360) + 360) % 360;
}

function alphaOf(token: string | undefined): number | undefined {
  if (token === undefined) return 1;
  const a = channel(token, 1);
  return a === undefined ? undefined : clamp(a, 0, 1);
}

function splitArgs(body: string): string[] {
  return body
    .replace(/\s*\/\s*/g, " / ")
    .split(/[\s,]+/)
    .filter((x) => x !== "");
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function rgbToHsl(c: Rgb): { h: number; s: number; l: number } {
  const r = c.r / 255;
  const g = c.g / 255;
  const b = c.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s, l };
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const f = (n: number): number => {
    const k = (n + h / 60) % 6;
    return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
  };
  return [f(5), f(3), f(1)];
}

export function rgbToHsv(c: Rgb): { h: number; s: number; v: number } {
  const { h } = rgbToHsl(c);
  const max = Math.max(c.r, c.g, c.b) / 255;
  const min = Math.min(c.r, c.g, c.b) / 255;
  return { h, s: max === 0 ? 0 : (max - min) / max, v: max };
}

export interface Hsva {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
  a: number; // 0..1
}

export function hsvaToHex(c: Hsva): string {
  const hex2 = (n: number): string =>
    Math.round(Math.min(255, Math.max(0, n)))
      .toString(16)
      .padStart(2, "0");
  const [r, g, b] = hsvToRgb(c.h, c.s, c.v);
  return "#" + hex2(r) + hex2(g) + hex2(b) + (c.a < 1 ? hex2(c.a * 255) : "");
}

// Reads #rrggbb or #rrggbbaa. Grey has no hue and black has no saturation, so those are kept from
// `previous`: otherwise the picker marker would jump to red when the colour passes through them.
export function hexToHsva(hex: string, previous?: Hsva): Hsva | undefined {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(hex);
  if (!m) return undefined;
  const n = parseInt(m[1], 16);
  const a = m[2] === undefined ? 1 : parseInt(m[2], 16) / 255;
  const { h, s, v } = rgbToHsv({ r: n >> 16, g: (n >> 8) & 255, b: n & 255, a });
  return {
    h: s === 0 && previous ? previous.h : h,
    s: v === 0 && previous ? previous.s : s,
    v,
    a
  };
}

export function parseColor(input: string): ParseResult {
  const s = input.trim().toLowerCase();
  if (s === "") return { ok: false, message: "Enter a colour, such as #1f6feb, rgb(31 111 235) or tomato." };
  const hex = parseHex(s);
  if (hex) return { ok: true, color: hex };
  if (NAME_MAP[s]) return { ok: true, color: parseHex(NAME_MAP[s]) as Rgb };
  if (s === "transparent") return { ok: true, color: { r: 0, g: 0, b: 0, a: 0 } };
  const fn = /^([a-z]+)\(\s*([^)]*)\)$/.exec(s);
  if (!fn) return { ok: false, message: `Not a colour I understand: "${input.trim().slice(0, 40)}".` };
  const name = fn[1];
  const parts = splitArgs(fn[2]);
  const slash = parts.indexOf("/");
  const args = slash >= 0 ? parts.slice(0, slash) : parts.slice(0, 3);
  const alphaToken = slash >= 0 ? parts[slash + 1] : parts.length > 3 ? parts[3] : undefined;
  const a = alphaOf(alphaToken);
  const bad = (what: string): ParseResult => ({
    ok: false,
    message: `Could not read ${what} in "${input.trim().slice(0, 40)}".`
  });
  if (args.length !== 3 || a === undefined) return bad("the " + name + " values");
  if (name === "rgb" || name === "rgba") {
    const v = args.map((t) => channel(t, 255));
    if (v.some((x) => x === undefined)) return bad("the rgb values");
    const [r, g, b] = v as number[];
    return { ok: true, color: { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a } };
  }
  if (name === "hsl" || name === "hsla" || name === "hsv" || name === "hsb") {
    const h = hueOf(args[0]);
    const sat = channel(args[1], 1);
    const third = channel(args[2], 1);
    if (h === undefined || sat === undefined || third === undefined) return bad("the " + name + " values");
    // Plain numbers for saturation and the third value are percentages: hsl(210 50 40) means 50% and 40%.
    const pct = (raw: string, v: number): number => (raw.endsWith("%") ? v : v > 1 ? v / 100 : v);
    const S = clamp(pct(args[1], sat), 0, 1);
    const T = clamp(pct(args[2], third), 0, 1);
    const [r, g, b] = name.startsWith("hsl") ? hslToRgb(h, S, T) : hsvToRgb(h, S, T);
    return { ok: true, color: { r, g, b, a } };
  }
  if (name === "oklch" || name === "oklab") {
    const L = channel(args[0], 1);
    if (L === undefined) return bad("the lightness");
    if (name === "oklch") {
      const C = channel(args[1], 0.4);
      const h = hueOf(args[2]);
      if (C === undefined || h === undefined) return bad("the oklch values");
      return { ok: true, color: { ...oklabToRgb(oklchToOklab({ L: clamp(L, 0, 1), C: Math.max(0, C), h })), a } };
    }
    const A = channel(args[1], 0.4);
    const B = channel(args[2], 0.4);
    if (A === undefined || B === undefined) return bad("the oklab values");
    return { ok: true, color: { ...oklabToRgb({ L: clamp(L, 0, 1), a: A, b: B }), a } };
  }
  return { ok: false, message: `Unknown colour function "${name}".` };
}

// ---- WCAG 2 ----

const toLinear = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
};
const fromLinear = (c: number): number => {
  const x = clamp(c, 0, 1);
  return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
};

export function relativeLuminance(c: Rgb): number {
  return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
}

// Alpha is composited over the background first, as browsers do.
export function over(fg: Rgb, bg: Rgb): Rgb {
  const a = fg.a;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

export function contrastRatio(fg: Rgb, bg: Rgb): number {
  const solidBg = bg.a < 1 ? over(bg, { r: 255, g: 255, b: 255, a: 1 }) : bg;
  const solidFg = fg.a < 1 ? over(fg, solidBg) : fg;
  const l1 = relativeLuminance(solidFg);
  const l2 = relativeLuminance(solidBg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export interface ContrastVerdicts {
  ratio: number;
  aaText: boolean; // 4.5
  aaLarge: boolean; // 3
  aaaText: boolean; // 7
  aaaLarge: boolean; // 4.5
  ui: boolean; // 3, for icons, borders and chart marks
}

export function contrastVerdicts(ratio: number): ContrastVerdicts {
  // Compare the unrounded ratio, as WCAG says a ratio of 4.499 does not pass 4.5.
  return {
    ratio,
    aaText: ratio >= 4.5,
    aaLarge: ratio >= 3,
    aaaText: ratio >= 7,
    aaaLarge: ratio >= 4.5,
    ui: ratio >= 3
  };
}

// ---- OKLab and OKLCH ----

export function rgbToOklab(c: Rgb): Oklab {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  };
}

// Returns unclamped sRGB 0..255 so callers can test the gamut; use clampRgb for display.
export function oklabToRgbRaw(lab: Oklab): { r: number; g: number; b: number } {
  const l = Math.pow(lab.L + 0.3963377774 * lab.a + 0.2158037573 * lab.b, 3);
  const m = Math.pow(lab.L - 0.1055613458 * lab.a - 0.0638541728 * lab.b, 3);
  const s = Math.pow(lab.L - 0.0894841775 * lab.a - 1.291485548 * lab.b, 3);
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ];
  const enc = (x: number): number => {
    const sign = x < 0 ? -1 : 1;
    const a = Math.abs(x);
    return sign * 255 * (a <= 0.0031308 ? 12.92 * a : 1.055 * Math.pow(a, 1 / 2.4) - 0.055);
  };
  return { r: enc(lin[0]), g: enc(lin[1]), b: enc(lin[2]) };
}

export function oklabToRgb(lab: Oklab): { r: number; g: number; b: number } {
  const x = oklabToRgbRaw(lab);
  return { r: clamp(x.r, 0, 255), g: clamp(x.g, 0, 255), b: clamp(x.b, 0, 255) };
}

export function oklabToOklch(lab: Oklab): Oklch {
  const C = Math.hypot(lab.a, lab.b);
  const h = C < 1e-4 ? 0 : ((Math.atan2(lab.b, lab.a) * 180) / Math.PI + 360) % 360;
  return { L: lab.L, C, h };
}

export function oklchToOklab(c: Oklch): Oklab {
  const r = (c.h * Math.PI) / 180;
  return { L: c.L, a: c.C * Math.cos(r), b: c.C * Math.sin(r) };
}

export const rgbToOklch = (c: Rgb): Oklch => oklabToOklch(rgbToOklab(c));

export function inGamut(c: Oklch, eps = 0.5): boolean {
  const x = oklabToRgbRaw(oklchToOklab(c));
  return [x.r, x.g, x.b].every((v) => v >= -eps && v <= 255 + eps);
}

// Colour for an OKLCH value, lowering chroma until it fits in sRGB so lightness and hue are kept.
export function oklchToRgbFit(c: Oklch): Rgb {
  let lo = 0;
  let hi = c.C;
  let C = c.C;
  if (!inGamut({ ...c, C })) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut({ ...c, C: mid })) lo = mid;
      else hi = mid;
    }
    C = lo;
  }
  const x = oklabToRgb(oklchToOklab({ L: c.L, C, h: c.h }));
  return { ...x, a: 1 };
}

// Delta E: Euclidean distance in OKLab, times 100.
export function deltaE(a: Rgb, b: Rgb): number {
  const x = rgbToOklab(a);
  const y = rgbToOklab(b);
  return 100 * Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}

// ---- Colour vision deficiency ----

export type CvdKind = "protan" | "deutan" | "tritan" | "mono";

const MACHADO: Record<"protan" | "deutan" | "tritan", number[][]> = {
  protan: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998]
  ],
  deutan: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881]
  ],
  tritan: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039]
  ]
};

export function simulateCvd(c: Rgb, kind: CvdKind): Rgb {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  if (kind === "mono") {
    const y = fromLinear(0.2126 * r + 0.7152 * g + 0.0722 * b);
    return { r: y, g: y, b: y, a: c.a };
  }
  const m = MACHADO[kind];
  const out = m.map((row) => fromLinear(row[0] * r + row[1] * g + row[2] * b));
  return { r: out[0], g: out[1], b: out[2], a: c.a };
}

// ---- Formatting ----

const hex2 = (n: number): string =>
  Math.round(clamp(n, 0, 255))
    .toString(16)
    .padStart(2, "0");
export const toHex = (c: Rgb): string => "#" + hex2(c.r) + hex2(c.g) + hex2(c.b);
export const toHexAlpha = (c: Rgb): string => toHex(c) + (c.a < 1 ? hex2(c.a * 255) : "");

const num = (n: number, digits = 2): string => {
  const s = n.toFixed(digits);
  return (s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s).replace(/^-0$/, "0");
};

export interface ColorFormats {
  hex: string;
  rgb: string;
  hsl: string;
  hsv: string;
  oklch: string;
  oklab: string;
  luminance: string;
}

export function formatColor(c: Rgb): ColorFormats {
  const hsl = rgbToHsl(c);
  const hsv = rgbToHsv(c);
  const lch = rgbToOklch(c);
  const lab = rgbToOklab(c);
  const alpha = c.a < 1 ? ` / ${num(c.a, 3)}` : "";
  const sat = (x: number): string => num(x * 100, 1) + "%";
  return {
    hex: toHexAlpha(c),
    rgb: `rgb(${Math.round(c.r)} ${Math.round(c.g)} ${Math.round(c.b)}${alpha})`,
    hsl: `hsl(${num(hsl.h, 1)} ${sat(hsl.s)} ${sat(hsl.l)}${alpha})`,
    hsv: `hsv(${num(hsv.h, 1)} ${sat(hsv.s)} ${sat(hsv.v)})`,
    oklch: `oklch(${num(lch.L, 4)} ${num(lch.C, 4)} ${num(lch.h, 1)}${alpha})`,
    oklab: `oklab(${num(lab.L, 4)} ${num(lab.a, 4)} ${num(lab.b, 4)}${alpha})`,
    luminance: num(relativeLuminance(c), 4)
  };
}

export function nearestName(c: Rgb): { name: string; hex: string; deltaE: number; exact: boolean } {
  let best = { name: "", hex: "", deltaE: Infinity, exact: false };
  const hex = toHex(c);
  for (const n of COLOR_NAMES) {
    if (n.hex === hex) return { name: n.name, hex: n.hex, deltaE: 0, exact: true };
    const d = deltaE(c, parseHex(n.hex) as Rgb);
    if (d < best.deltaE) best = { name: n.name, hex: n.hex, deltaE: d, exact: false };
  }
  return best;
}

// Eleven steps from near white to near black at the colour's own hue and chroma (fitted to sRGB).
export function rampOf(c: Rgb, steps = 11): { label: string; hex: string; isBase: boolean }[] {
  const lch = rgbToOklch(c);
  const out: { label: string; hex: string; isBase: boolean; L: number }[] = [];
  const hi = 0.97;
  const lo = 0.2;
  for (let i = 0; i < steps; i++) {
    const L = hi - ((hi - lo) * i) / (steps - 1);
    const hexv = toHex(oklchToRgbFit({ L, C: lch.C, h: lch.h }));
    out.push({ label: String(i === 0 ? 50 : i * 100), hex: hexv, isBase: false, L });
  }
  // Mark the step whose lightness is closest to the colour itself.
  let at = 0;
  out.forEach((o, i) => {
    if (Math.abs(o.L - lch.L) < Math.abs(out[at].L - lch.L)) at = i;
  });
  out[at].isBase = true;
  return out.map(({ label, hex, isBase }) => ({ label, hex, isBase }));
}
