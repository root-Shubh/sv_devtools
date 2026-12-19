// Data converter: JSON, YAML, TOML, XML, CSV and NDJSON in any direction. Pure functions.
// Everything goes through a plain JavaScript value, so key order is kept as written (except that
// JavaScript itself lists whole-number keys such as "10" first, in numeric order).

import { parseYaml, toYaml } from "./yaml";
import { parseToml, toToml } from "./toml";
import { parseXml, toXml } from "./xml";

export type Format = "json" | "yaml" | "toml" | "xml" | "csv" | "ndjson";
export const FORMATS: readonly Format[] = ["json", "yaml", "toml", "xml", "csv", "ndjson"];
export const FORMAT_LABEL: Record<Format, string> = {
  json: "JSON",
  yaml: "YAML",
  toml: "TOML",
  xml: "XML",
  csv: "CSV",
  ndjson: "NDJSON"
};

export const MAX_CHARS = 2_000_000;
export const MAX_ROWS = 100_000;

export type Converted = { ok: true; text: string; from: Format; to: Format } | { ok: false; message: string };

export interface ConvertOptions {
  indent?: number | "\t";
  inferTypes?: boolean; // CSV cells: turn 12, 1.5, true and false into numbers and booleans
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// ---- CSV ----

export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let wasQuoted = false;
  const src = text.replace(/^\uFEFF/, "");
  const endRow = (): void => {
    row.push(field);
    rows.push(row);
    row = [];
    field = "";
    wasQuoted = false;
    if (rows.length > MAX_ROWS) throw new Error(`Too many rows (the limit is ${MAX_ROWS.toLocaleString("en-US")}).`);
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "" && !wasQuoted) {
      quoted = true;
      wasQuoted = true;
    } else if (c === delimiter) {
      row.push(field);
      field = "";
      wasQuoted = false;
    } else if (c === "\r" && src[i + 1] === "\n") {
      // The \n on the next pass ends the row.
    } else if (c === "\n" || c === "\r") endRow();
    else field += c;
  }
  if (quoted) throw new Error("A quoted CSV field is never closed.");
  if (field !== "" || row.length > 0) endRow();
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

export function detectDelimiter(text: string): string {
  const head = text.split(/\r?\n/).slice(0, 5).join("\n");
  let best = ",";
  let bestCount = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const n = head.split(d).length - 1;
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}

export function inferCell(s: string): unknown {
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n) && (Number.isSafeInteger(n) || /[.eE]/.test(s))) return n;
  }
  return s;
}

function csvToValue(text: string, infer: boolean): unknown[] {
  const rows = parseDelimited(text, detectDelimiter(text));
  if (rows.length === 0) throw new Error("The CSV is empty.");
  const headers = rows[0].map((h, i) => (h.trim() === "" ? `column${i + 1}` : h.trim()));
  const seen = new Map<string, number>();
  const names = headers.map((h) => {
    const n = seen.get(h) ?? 0;
    seen.set(h, n + 1);
    return n === 0 ? h : `${h}_${n + 1}`;
  });
  return rows.slice(1).map((r) => {
    const o: Obj = {};
    names.forEach((h, i) => {
      const cell = r[i] ?? "";
      o[h] = infer ? inferCell(cell) : cell;
    });
    return o;
  });
}

function csvCell(v: unknown): string {
  if (v === undefined || v === null) return "";
  const t = typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\r\n]/.test(t) || /^\s|\s$/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}

function valueToCsv(value: unknown): string {
  let rows: unknown[];
  if (Array.isArray(value)) rows = value;
  else if (isObj(value)) rows = [value];
  else throw new Error("CSV needs a list of records (an array of objects).");
  if (rows.length > MAX_ROWS) throw new Error(`Too many rows (the limit is ${MAX_ROWS.toLocaleString("en-US")}).`);
  const headers: string[] = [];
  const seen = new Set<string>();
  const objects = rows.map((r) => (isObj(r) ? r : { value: r }));
  for (const o of objects) {
    for (const k of Object.keys(o)) {
      if (!seen.has(k)) {
        seen.add(k);
        headers.push(k);
      }
    }
  }
  const lines = [headers.map(csvCell).join(",")];
  for (const o of objects) lines.push(headers.map((h) => csvCell(o[h])).join(","));
  return lines.join("\n") + "\n";
}

// ---- NDJSON ----

function ndjsonToValue(text: string): unknown[] {
  const out: unknown[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    if (line.trim() === "") return;
    try {
      out.push(JSON.parse(line));
    } catch (err) {
      throw new Error(`NDJSON line ${i + 1} is not valid JSON: ${err instanceof Error ? err.message : ""}`);
    }
    if (out.length > MAX_ROWS) throw new Error(`Too many lines (the limit is ${MAX_ROWS.toLocaleString("en-US")}).`);
  });
  if (out.length === 0) throw new Error("The NDJSON input has no lines.");
  return out;
}

function valueToNdjson(value: unknown): string {
  const items = Array.isArray(value) ? value : [value];
  return items.map((v) => JSON.stringify(v)).join("\n") + "\n";
}

// ---- Detection ----

export function detectFormat(input: string): Format | undefined {
  const t = input.trim();
  if (t === "") return undefined;
  const lines = t.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (/^[{[]/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      if (lines.length > 1 && lines.every((l) => /^[{[]/.test(l.trim()))) {
        try {
          ndjsonToValue(t);
          return "ndjson";
        } catch {
          // fall through: it may still be YAML flow style
        }
      }
    }
  } else if (/^"|^-?\d|^(true|false|null)$/.test(t)) {
    try {
      JSON.parse(t);
      return "json";
    } catch {
      // not a JSON scalar
    }
  }
  if (t.startsWith("<")) return "xml";
  if (
    lines.some((l) => /^\s*\[{1,2}[^\]]+\]{1,2}\s*$/.test(l)) ||
    lines.every((l) => /^\s*(#.*|[A-Za-z0-9_."'-]+\s*=.*)$/.test(l))
  ) {
    try {
      parseToml(t);
      return "toml";
    } catch {
      // not TOML
    }
  }
  try {
    const y = parseYaml(t);
    if (typeof y === "object" && y !== null) return "yaml";
  } catch {
    // not YAML
  }
  // Looks like JSON but is not valid: let the JSON reader report the error.
  if (/^[{[]/.test(t)) return "json";
  const d = detectDelimiter(t);
  if (lines.length >= 2 && lines[0].includes(d)) return "csv";
  return undefined;
}

// ---- Conversion ----

function parseAs(format: Format, input: string, options: ConvertOptions): unknown {
  switch (format) {
    case "json":
      return JSON.parse(input);
    case "yaml":
      return parseYaml(input);
    case "toml":
      return parseToml(input);
    case "xml":
      return parseXml(input);
    case "csv":
      return csvToValue(input, options.inferTypes !== false);
    case "ndjson":
      return ndjsonToValue(input);
  }
}

function writeAs(format: Format, value: unknown, options: ConvertOptions): string {
  const indent = options.indent ?? 2;
  switch (format) {
    case "json":
      return JSON.stringify(value, null, indent) + "\n";
    case "yaml":
      return toYaml(value, typeof indent === "number" ? indent : 2);
    case "toml":
      return toToml(value);
    case "xml":
      return toXml(value, typeof indent === "number" ? indent : 2);
    case "csv":
      return valueToCsv(value);
    case "ndjson":
      return valueToNdjson(value);
  }
}

export function convertData(input: string, from: Format | "auto", to: Format, options: ConvertOptions = {}): Converted {
  if (input.trim() === "") return { ok: false, message: "Nothing to convert. Paste some data." };
  if (input.length > MAX_CHARS) return { ok: false, message: "The input is over 2 million characters." };
  let source: Format;
  if (from === "auto") {
    const d = detectFormat(input);
    if (!d) return { ok: false, message: "Could not tell which format this is. Pick the input format." };
    source = d;
  } else source = from;
  let value: unknown;
  try {
    value = parseAs(source, input, options);
  } catch (err) {
    const m = err instanceof Error ? err.message : "Could not read the input.";
    const msg = source === "json" && !/^JSON/i.test(m) ? `Invalid JSON: ${m}` : m;
    return { ok: false, message: from === "auto" ? `Read as ${FORMAT_LABEL[source]}. ${msg}` : msg };
  }
  try {
    return { ok: true, text: writeAs(to, value, options), from: source, to };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not write the output." };
  }
}

// Parses the input as the given format into a value (used by the table viewer and type generators).
export function readData(
  input: string,
  from: Format | "auto"
): { ok: true; value: unknown; format: Format } | { ok: false; message: string } {
  const r = convertData(input, from, "json", { indent: 0 });
  if (!r.ok) return r;
  return { ok: true, value: JSON.parse(r.text), format: r.from };
}
