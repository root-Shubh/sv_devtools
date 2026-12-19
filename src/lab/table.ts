// Table viewer data: turns a JSON array of objects, NDJSON, CSV or YAML list into columns, rows and
// simple column statistics. The three serialisers at the bottom are self-contained on purpose: the
// webview embeds their source to copy the rows that are currently shown, so the code that runs in the
// panel is the code that is unit tested.

import { readData } from "./data";

export const MAX_TABLE_ROWS = 5000;

export type Cell = string | number | boolean | null;
export type ColumnType = "number" | "text" | "boolean" | "date" | "json" | "mixed" | "empty";

export interface Column {
  name: string;
  type: ColumnType;
  distinct: number;
  nulls: number;
  min?: string; // shown as text so numbers and dates can share one field
  max?: string;
  bins?: number[]; // numeric columns: ten equal-width counts
  lo?: number;
  hi?: number;
}

export interface TableData {
  columns: Column[];
  rows: Cell[][]; // at most MAX_TABLE_ROWS
  total: number; // rows in the input
  shown: number;
  truncated: boolean;
  source: string; // json, ndjson, csv, yaml
}

export type TableResult = { ok: true; data: TableData } | { ok: false; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const DATEISH = /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?)?$/;

function toCell(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  return JSON.stringify(v);
}

// Finds the list of records: the value itself, or the only array of objects inside an object.
function records(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (isObj(value)) {
    const arrays = Object.values(value).filter((v) => Array.isArray(v) && v.length > 0 && v.every(isObj));
    if (arrays.length === 1) return arrays[0] as unknown[];
    return [value];
  }
  return undefined;
}

export function buildTable(input: string): TableResult {
  if (input.trim() === "") return { ok: false, message: "Paste a JSON array of objects, NDJSON or CSV." };
  let read: ReturnType<typeof readData> = readData(input, "auto");
  if (!read.ok) {
    // A single-column CSV has no delimiter to recognise.
    const csv = readData(input, "csv");
    if (csv.ok) read = csv;
  }
  if (!read.ok) return read;
  if (read.format === "xml" || read.format === "toml") {
    return { ok: false, message: "The table viewer reads JSON, NDJSON, CSV and YAML lists." };
  }
  const list = records(read.value);
  if (!list || list.length === 0) return { ok: false, message: "There are no rows to show. Use an array of objects." };
  const names: string[] = [];
  const seen = new Set<string>();
  const objs = list.map((r) => (isObj(r) ? r : { value: r }));
  for (const o of objs) {
    for (const k of Object.keys(o)) {
      if (!seen.has(k)) {
        seen.add(k);
        names.push(k);
      }
    }
  }
  if (names.length === 0) return { ok: false, message: "The records have no fields." };
  const all = objs.map((o) => names.map((n) => toCell(o[n])));
  const columns = names.map((name, c) =>
    describe(
      name,
      all.map((r) => r[c]),
      objs.map((o) => o[names[c]])
    )
  );
  const rows = all.slice(0, MAX_TABLE_ROWS);
  return {
    ok: true,
    data: {
      columns,
      rows,
      total: all.length,
      shown: rows.length,
      truncated: all.length > rows.length,
      source: read.format
    }
  };
}

function describe(name: string, cells: Cell[], raw: unknown[]): Column {
  const present = cells.filter((c) => c !== null);
  const nulls = cells.length - present.length;
  const distinct = new Set(present.map((c) => typeof c + ":" + String(c))).size;
  const col: Column = { name, type: "empty", distinct, nulls };
  if (present.length === 0) return col;
  const kinds = new Set(present.map((c) => typeof c));
  const nested = raw.some((v) => v !== null && typeof v === "object");
  if (nested) col.type = kinds.size === 1 && !raw.some((v) => v !== null && typeof v !== "object") ? "json" : "mixed";
  else if (kinds.size > 1) col.type = "mixed";
  else if (kinds.has("number")) col.type = "number";
  else if (kinds.has("boolean")) col.type = "boolean";
  else col.type = present.every((c) => DATEISH.test(String(c))) ? "date" : "text";
  if (col.type === "number") {
    const nums = present as number[];
    let lo = Infinity;
    let hi = -Infinity;
    for (const n of nums) {
      if (n < lo) lo = n;
      if (n > hi) hi = n;
    }
    col.min = String(lo);
    col.max = String(hi);
    col.lo = lo;
    col.hi = hi;
    const bins = new Array<number>(10).fill(0);
    for (const n of nums) bins[hi === lo ? 0 : Math.min(9, Math.floor(((n - lo) / (hi - lo)) * 10))]++;
    col.bins = bins;
  } else if (col.type === "date" || col.type === "text") {
    let lo = String(present[0]);
    let hi = lo;
    for (const c of present) {
      const s = String(c);
      if (s < lo) lo = s;
      if (s > hi) hi = s;
    }
    col.min = lo.length > 40 ? lo.slice(0, 40) + "..." : lo;
    col.max = hi.length > 40 ? hi.slice(0, 40) + "..." : hi;
  }
  return col;
}

// ---- Serialisers (self-contained: no outside references) ----

export function tableToCsv(names: string[], rows: Cell[][]): string {
  const cell = (v: Cell): string => {
    if (v === null) return "";
    const t = String(v);
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  return [names.map((n) => cell(n)).join(","), ...rows.map((r) => r.map(cell).join(","))].join("\n") + "\n";
}

export function tableToJson(names: string[], rows: Cell[][]): string {
  return JSON.stringify(
    rows.map((r) => {
      const o: Record<string, Cell> = {};
      names.forEach((n, i) => {
        o[n] = r[i];
      });
      return o;
    }),
    null,
    2
  );
}

export function tableToMarkdown(names: string[], rows: Cell[][]): string {
  const cell = (v: Cell): string =>
    (v === null ? "" : String(v)).replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\r?\n/g, "<br>");
  return (
    "| " +
    names.map(cell).join(" | ") +
    " |\n| " +
    names.map(() => "---").join(" | ") +
    " |\n" +
    rows.map((r) => "| " + r.map(cell).join(" | ") + " |").join("\n") +
    "\n"
  );
}
