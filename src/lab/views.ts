// Structured results for the Color and Data Lab views, and the text each tool returns. Pure functions.

import {
  parseColor,
  formatColor,
  contrastRatio,
  contrastVerdicts,
  ContrastVerdicts,
  nearestName,
  rampOf,
  simulateCvd,
  toHex,
  toHexAlpha,
  rgbToOklch,
  Rgb
} from "./color";
import {
  parsePalette,
  analyzePalette,
  suggestFix,
  exportPalette,
  deltaEMatrix,
  tokenContrast,
  Analysis,
  ExportFormat,
  Mode,
  Purpose,
  SURFACE,
  TokenReport
} from "./palette";
import { convertData, Format, FORMATS } from "./data";
import { generateTypes, Target, TARGETS } from "./types";
import { buildTable, TableData } from "./table";

export type Options = Record<string, string | boolean>;
export type LabText = { ok: true; text: string } | { ok: false; message: string };

export const LAB_TOOL_IDS = ["color", "palette", "tokens", "table", "data-convert", "json-to-types"] as const;
export const isLabTool = (id: string): boolean => (LAB_TOOL_IDS as readonly string[]).includes(id);

export interface ContrastRow {
  label: string;
  fg: string;
  bg: string;
  verdicts: ContrastVerdicts;
}

export interface ColorView {
  kind: "color";
  hex: string;
  swatch: string;
  name: { name: string; hex: string; exact: boolean; deltaE: number };
  formats: { label: string; value: string }[];
  contrasts: ContrastRow[];
  ramp: { label: string; hex: string; isBase: boolean }[];
  cvd: { kind: string; label: string; hex: string }[];
  customBackground: boolean;
  background?: string;
}

export interface PaletteView {
  kind: "palette";
  purpose: Purpose;
  mode: Mode;
  surface: string;
  entries: { name?: string; hex: string; L: number; C: number; h: number; ratio: number }[];
  errors: string[];
  analysis: Analysis;
  matrices: { normal: number[][]; protan: number[][]; deutan: number[][]; tritan: number[][] };
  thresholds: { normal: number; cvd: number };
  fix?: {
    fixed: boolean;
    changed: boolean;
    message: string;
    text: string;
    changes: { index: number; from: string; to: string }[];
  };
  exports: Record<ExportFormat, string>;
}

export interface TokensView {
  kind: "tokens";
  report: TokenReport;
}

export interface TableView extends TableData {
  kind: "table";
}

export type LabView = ColorView | PaletteView | TokensView | TableView;

const num = (n: number, d = 2): string => n.toFixed(d);
const round1 = (n: number): number => Math.round(n * 10) / 10;
const mark = (b: boolean): string => (b ? "pass" : "FAIL");

// ---- Color ----

export const DARK_BACKGROUND = "#1e1e1e";

function colorModel(input: string, extra: string): { ok: true; view: ColorView } | { ok: false; message: string } {
  const first = input.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  const r = parseColor(first);
  if (!r.ok) return r;
  const c = r.color;
  const f = formatColor(c);
  const solid = c.a < 1 ? { ...c, a: 1 } : c;
  const rows: ContrastRow[] = [];
  const addBg = (label: string, bg: Rgb): void => {
    rows.push({ label, fg: toHexAlpha(c), bg: toHex(bg), verdicts: contrastVerdicts(contrastRatio(c, bg)) });
  };
  addBg("On light (#ffffff)", { r: 255, g: 255, b: 255, a: 1 });
  addBg(`On dark (${DARK_BACKGROUND})`, { r: 30, g: 30, b: 30, a: 1 });
  let background: string | undefined;
  if (extra.trim() !== "") {
    const cb = parseColor(extra.split(/\r?\n/)[0]);
    if (!cb.ok) return { ok: false, message: `Background: ${cb.message}` };
    addBg(`On custom (${toHex(cb.color)})`, cb.color);
    background = toHexAlpha(cb.color);
  }
  const white: Rgb = { r: 255, g: 255, b: 255, a: 1 };
  const black: Rgb = { r: 0, g: 0, b: 0, a: 1 };
  rows.push({
    label: "White text on this colour",
    fg: "#ffffff",
    bg: toHex(solid),
    verdicts: contrastVerdicts(contrastRatio(white, solid))
  });
  rows.push({
    label: "Black text on this colour",
    fg: "#000000",
    bg: toHex(solid),
    verdicts: contrastVerdicts(contrastRatio(black, solid))
  });
  const n = nearestName(solid);
  const cvd = [
    { kind: "normal", label: "Normal vision", hex: toHex(solid) },
    { kind: "protan", label: "Protanopia", hex: toHex(simulateCvd(solid, "protan")) },
    { kind: "deutan", label: "Deuteranopia", hex: toHex(simulateCvd(solid, "deutan")) },
    { kind: "tritan", label: "Tritanopia", hex: toHex(simulateCvd(solid, "tritan")) },
    { kind: "mono", label: "Monochrome", hex: toHex(simulateCvd(solid, "mono")) }
  ];
  return {
    ok: true,
    view: {
      kind: "color",
      hex: f.hex,
      swatch: toHexAlpha(c),
      name: { name: n.name, hex: n.hex, exact: n.exact, deltaE: round1(n.deltaE) },
      formats: [
        { label: "HEX", value: f.hex },
        { label: "RGB", value: f.rgb },
        { label: "HSL", value: f.hsl },
        { label: "HSV", value: f.hsv },
        { label: "OKLCH", value: f.oklch },
        { label: "OKLab", value: f.oklab },
        { label: "Luminance", value: f.luminance }
      ],
      contrasts: rows,
      ramp: rampOf(solid),
      cvd,
      customBackground: background !== undefined,
      background
    }
  };
}

function colorText(v: ColorView): string {
  const out = [`${v.hex}  ${v.name.exact ? v.name.name : "near " + v.name.name}`, ""];
  for (const f of v.formats) out.push(`${f.label.padEnd(9)} ${f.value}`);
  out.push("");
  for (const c of v.contrasts) {
    const d = c.verdicts;
    out.push(`${c.label}: ${num(d.ratio)}:1  AA text ${mark(d.aaText)}, AAA text ${mark(d.aaaText)}, UI ${mark(d.ui)}`);
  }
  out.push("", "Colour vision: " + v.cvd.map((c) => `${c.label} ${c.hex}`).join(", "));
  return out.join("\n");
}

// ---- Palette ----

const PURPOSES: Purpose[] = ["categorical", "sequential", "diverging"];

function paletteModel(
  input: string,
  extra: string,
  options: Options
): { ok: true; view: PaletteView } | { ok: false; message: string } {
  const purpose = PURPOSES.includes(options.purpose as Purpose) ? (options.purpose as Purpose) : "categorical";
  const mode: Mode = options.mode === "dark" ? "dark" : "light";
  const { entries, errors } = parsePalette(input);
  if (entries.length === 0) {
    return { ok: false, message: errors[0] ?? "Paste colours, one per line or separated by commas." };
  }
  const surfaceText = extra.trim() === "" ? SURFACE[mode] : extra.split(/\r?\n/)[0];
  const s = parseColor(surfaceText);
  if (!s.ok) return { ok: false, message: `Surface: ${s.message}` };
  const surface = s.color.a < 1 ? { ...s.color, a: 1 } : s.color;
  const analysis = analyzePalette(entries, purpose, mode, surface);
  const colors = entries.map((e) => e.color);
  const matrix = (k: "normal" | "protan" | "deutan" | "tritan"): number[][] =>
    deltaEMatrix(colors, k).map((r) => r.map(round1));
  const fix = analysis.overall === "pass" ? undefined : suggestFix(entries, purpose, mode, surface);
  return {
    ok: true,
    view: {
      kind: "palette",
      purpose,
      mode,
      surface: toHex(surface),
      entries: entries.map((e) => {
        const l = rgbToOklch(e.color);
        return {
          name: e.name,
          hex: toHexAlpha(e.color),
          L: Math.round(l.L * 1000) / 1000,
          C: Math.round(l.C * 1000) / 1000,
          h: Math.round(l.h),
          ratio: Math.round(contrastRatio(e.color, surface) * 100) / 100
        };
      }),
      errors,
      analysis,
      matrices: {
        normal: matrix("normal"),
        protan: matrix("protan"),
        deutan: matrix("deutan"),
        tritan: matrix("tritan")
      },
      thresholds: { normal: 15, cvd: 8 },
      fix: fix && {
        fixed: fix.fixed,
        changed: fix.changed,
        message: fix.message,
        text: entries.map((e, i) => (e.name ? e.name + ": " : "") + fix.palette[i]).join("\n"),
        changes: fix.changes
      },
      exports: exportPalette(entries, purpose)
    }
  };
}

const STATUS_WORD: Record<string, string> = { pass: "PASS", warn: "WARN", fail: "FAIL", info: "INFO" };

function paletteText(v: PaletteView): string {
  const out = [
    `Palette check: ${v.purpose}, ${v.mode} mode, surface ${v.surface}: ${STATUS_WORD[v.analysis.overall]}`,
    ""
  ];
  for (const c of v.analysis.checks) out.push(`${STATUS_WORD[c.status].padEnd(5)} ${c.label}: ${c.value}`);
  if (v.analysis.worst) out.push("", `Worst: ${v.analysis.worst}`);
  if (v.fix) out.push("", `Suggested fix: ${v.fix.message}`, ...(v.fix.changed ? [v.fix.text] : []));
  return out.join("\n");
}

// ---- Tokens ----

function tokensText(r: TokenReport): string {
  const out = [
    `${r.pairs.length} pair${r.pairs.length === 1 ? "" : "s"} (${r.mode === "roles" ? "text on background tokens" : "every pair"}), worst first`,
    ""
  ];
  for (const p of r.pairs) {
    const d = p.verdicts;
    out.push(
      `${num(d.ratio).padStart(6)}:1  AA ${mark(d.aaText)}  AAA ${mark(d.aaaText)}  UI ${mark(d.ui)}  ${p.fg} ${p.fgHex} on ${p.bg} ${p.bgHex}`
    );
  }
  for (const e of r.errors) out.push("", e);
  if (r.truncated) out.push("", "Only the first 300 pairs are shown.");
  return out.join("\n");
}

// ---- Table ----

function tableText(d: TableData): string {
  const q = (v: unknown): string => {
    const t = v === null ? "" : String(v);
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return [d.columns.map((c) => q(c.name)).join(","), ...d.rows.map((r) => r.map(q).join(","))].join("\n") + "\n";
}

// ---- Entry points ----

const choice = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

export function runLabTool(id: string, input: string, extra: string, options: Options = {}): LabText | undefined {
  if (!isLabTool(id)) return undefined;
  try {
    switch (id) {
      case "color": {
        const m = colorModel(input, extra);
        return m.ok ? { ok: true, text: colorText(m.view) } : m;
      }
      case "palette": {
        const m = paletteModel(input, extra, options);
        return m.ok ? { ok: true, text: paletteText(m.view) } : m;
      }
      case "tokens": {
        if (input.trim() === "")
          return { ok: false, message: "Paste design tokens, one per line, such as --text: #111111." };
        const r = tokenContrast(input);
        if (r.pairs.length === 0)
          return { ok: false, message: r.errors[0] ?? "Need at least two colour tokens to compare." };
        return { ok: true, text: tokensText(r) };
      }
      case "table": {
        const t = buildTable(input);
        return t.ok ? { ok: true, text: tableText(t.data) } : t;
      }
      case "data-convert": {
        const from = choice<Format | "auto">(options.from, ["auto", ...FORMATS], "auto");
        const to = choice<Format>(options.to, FORMATS, "yaml");
        const indent = options.indent === "tab" ? "\t" : options.indent === "4" ? 4 : 2;
        const r = convertData(input, from, to, { indent, inferTypes: options.infer !== false });
        return r.ok ? { ok: true, text: r.text } : r;
      }
      case "json-to-types": {
        const target = choice<Target>(
          options.target,
          TARGETS.map((t) => t.value),
          "typescript"
        );
        return generateTypes(input, target);
      }
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not run the tool." };
  }
  return undefined;
}

export function buildLabView(id: string, input: string, extra: string, options: Options = {}): LabView | undefined {
  switch (id) {
    case "color": {
      const m = colorModel(input, extra);
      return m.ok ? m.view : undefined;
    }
    case "palette": {
      const m = paletteModel(input, extra, options);
      return m.ok ? m.view : undefined;
    }
    case "tokens": {
      if (input.trim() === "") return undefined;
      const r = tokenContrast(input);
      return r.pairs.length ? { kind: "tokens", report: r } : undefined;
    }
    case "table": {
      const t = buildTable(input);
      return t.ok ? { kind: "table", ...t.data } : undefined;
    }
    default:
      return undefined;
  }
}
