// Structured results for the Toolbox views. Pure functions: the extension runs a transform and, for tools
// with a purpose-built view, also builds the data that view needs. No VS Code imports.

import { base64Bytes, base64Decode, fileTypeOf } from "../tools/encoding/base64";
import { runTransform, findTransform } from "./transforms";
import { viewSpecFor, relativeTime } from "./registry";
import { formatJson, validateJson, positionToLineColumn } from "../tools/json/format";
import { findJsonErrorOffset } from "./jsonLocate";
import { decodeJwt, DecodedJwt } from "../tools/developer/jwt";
import { diffLines, diffSummary, unifiedDiff, DiffLine, DiffOptions } from "../tools/text/diff";
import { compareJson, JsonChange } from "../tools/json/compare";
import { timestampToDate, dateToTimestamp, formatInZone } from "../tools/encoding/timestamps";
import { magicDecode, describeChain, MagicStop } from "./magic";
import { LabView, buildLabView, runLabTool } from "../lab/views";

export type Options = Record<string, string | boolean>;

export interface SideCell {
  n: number;
  text: string;
}

export type DiffRow = { t: "eq" | "chg" | "add" | "del"; l?: SideCell; r?: SideCell } | { t: "gap"; skipped: number };

export interface Chip {
  label: string;
  value: string;
  copy?: boolean; // false for facts that are not worth copying, such as a length
}

export type ToolView =
  | { kind: "bytes"; label: string; ext: string; image: boolean; size: number; hexDump: string; base64: string }
  | { kind: "json"; value: unknown; valid: true }
  | {
      kind: "jwt";
      header: Record<string, unknown>;
      payload: Record<string, unknown>;
      alg: string;
      status: { state: "valid-window" | "expired" | "not-yet" | "no-expiry"; label: string; detail: string };
      signature: { verified: false; label: string; detail: string };
      times: { claim: string; iso: string; relative: string }[];
      notes: string[];
    }
  | { kind: "diff"; rows: DiffRow[]; added: number; removed: number }
  | {
      kind: "jsondiff";
      changes: { kind: JsonChange["kind"]; path: string; from?: string; to?: string }[];
    }
  | {
      kind: "timestamp";
      seconds: number;
      milliseconds: number;
      iso: string;
      relative: string;
      weekday: string;
      unit: string;
      zones: { zone: string; value: string }[];
    }
  | {
      kind: "magic";
      chain: string; // "Base64 decode > URL decode > JSON"
      steps: { op: string; toolId: string; toolLabel: string; input: string; output: string; clipped: boolean }[];
      stopped: MagicStop;
      note: string;
      finalKind: "json" | "text";
    }
  | { kind: "chips"; chips: Chip[] }
  | LabView;

export interface ErrorLocation {
  line: number;
  column: number;
  context: { n: number; text: string }[];
}

export type ToolboxResult =
  | { ok: true; text: string; view?: ToolView; ms: number; inputBytes: number; outputBytes: number }
  | { ok: false; message: string; location?: ErrorLocation; ms: number; inputBytes: number };

const byteLength = (s: string): number => Buffer.byteLength(s, "utf8");
const clip = (s: string, max = 400): string => (s.length > max ? s.slice(0, max) + "..." : s);

// ---- JSON ----

// Up to two lines either side of the failing line, so the view can point at the exact spot.
export function errorContext(input: string, line: number): { n: number; text: string }[] {
  const lines = input.split(/\r?\n/);
  const out: { n: number; text: string }[] = [];
  for (let n = Math.max(1, line - 2); n <= Math.min(lines.length, line + 2); n++) {
    out.push({ n, text: clip(lines[n - 1], 200) });
  }
  return out;
}

function jsonErrorLocation(input: string): ErrorLocation | undefined {
  const v = validateJson(input);
  if (v.ok) return undefined;
  let line = v.line;
  let column = v.column;
  if (line === undefined || column === undefined) {
    const offset = findJsonErrorOffset(input);
    if (offset === undefined) return undefined;
    ({ line, column } = positionToLineColumn(input, offset));
  }
  return { line, column, context: errorContext(input, line) };
}

// ---- JWT ----

export function buildJwtView(jwt: DecodedJwt, now: Date): Extract<ToolView, { kind: "jwt" }> {
  const nowMs = now.getTime();
  const exp = typeof jwt.payload.exp === "number" ? jwt.payload.exp * 1000 : undefined;
  const nbf = typeof jwt.payload.nbf === "number" ? jwt.payload.nbf * 1000 : undefined;
  let status: Extract<ToolView, { kind: "jwt" }>["status"];
  if (exp !== undefined && exp < nowMs) {
    status = { state: "expired", label: "Expired", detail: `Expired ${relativeTime(exp, nowMs)}.` };
  } else if (nbf !== undefined && nbf > nowMs) {
    status = { state: "not-yet", label: "Not yet valid", detail: `Becomes valid ${relativeTime(nbf, nowMs)}.` };
  } else if (exp !== undefined) {
    status = {
      state: "valid-window",
      label: "Not expired",
      detail: `Expires ${relativeTime(exp, nowMs)}. This only checks the clock, not the token.`
    };
  } else {
    status = {
      state: "no-expiry",
      label: "No expiry claim",
      detail: "The token has no exp claim, so it never expires."
    };
  }
  const times: { claim: string; iso: string; relative: string }[] = [];
  for (const claim of ["iat", "nbf", "exp"]) {
    const v = jwt.payload[claim];
    if (typeof v === "number" && Number.isFinite(v) && Math.abs(v * 1000) <= 8.64e15) {
      times.push({ claim, iso: new Date(v * 1000).toISOString(), relative: relativeTime(v * 1000, nowMs) });
    }
  }
  const alg = typeof jwt.header.alg === "string" ? jwt.header.alg : "unknown";
  const unsigned = alg.toLowerCase() === "none" || jwt.signature === "";
  return {
    kind: "jwt",
    header: jwt.header,
    payload: jwt.payload,
    alg,
    status,
    // The Toolbox has no key to check against, so the signature is never reported as verified.
    signature: {
      verified: false,
      label: unsigned ? "Unsigned token" : "Signature not verified",
      detail: unsigned
        ? "The token carries no signature, so anyone could have written these claims."
        : "Decoding only shows what the token claims. Use the JWT Decoder command to check an HMAC signature."
    },
    times,
    notes: jwt.notes
  };
}

// ---- Text diff ----

// Pairs removed and added runs side by side, then folds long unchanged stretches into one gap row.
export function buildSideBySide(lines: DiffLine[], context = 3): DiffRow[] {
  const rows: DiffRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.kind === "equal") {
      rows.push({
        t: "eq",
        l: { n: line.leftLine ?? 0, text: line.text },
        r: { n: line.rightLine ?? 0, text: line.text }
      });
      i++;
      continue;
    }
    const removed: DiffLine[] = [];
    const added: DiffLine[] = [];
    while (i < lines.length && lines[i].kind !== "equal") {
      (lines[i].kind === "removed" ? removed : added).push(lines[i]);
      i++;
    }
    for (let k = 0; k < Math.max(removed.length, added.length); k++) {
      const a = removed[k];
      const b = added[k];
      rows.push({
        t: a && b ? "chg" : a ? "del" : "add",
        l: a ? { n: a.leftLine ?? 0, text: a.text } : undefined,
        r: b ? { n: b.rightLine ?? 0, text: b.text } : undefined
      });
    }
  }
  const keep = rows.map(() => false);
  rows.forEach((row, idx) => {
    if (row.t === "eq") return;
    for (let k = Math.max(0, idx - context); k <= Math.min(rows.length - 1, idx + context); k++) keep[k] = true;
  });
  const out: DiffRow[] = [];
  let skipped = 0;
  rows.forEach((row, idx) => {
    if (keep[idx]) {
      if (skipped) out.push({ t: "gap", skipped });
      skipped = 0;
      out.push(row);
    } else {
      skipped++;
    }
  });
  if (skipped && out.length) out.push({ t: "gap", skipped });
  return out;
}

// ---- Timestamp ----

// "2026-11-14 10:30:00" without the zone suffix that formatInZone appends.
const zoneTime = (date: Date, zone: string): string => formatInZone(date, zone).slice(0, 19);

const ZONES = ["UTC", "America/New_York", "Europe/London", "Asia/Kolkata", "Asia/Tokyo"];

// True when two zone names keep the same clock at the date and in January and July of its year, which
// catches aliases (Asia/Calcutta and Asia/Kolkata, Etc/UTC and UTC) but not UTC and Europe/London.
function sameZone(a: string, b: string, date: Date): boolean {
  if (a === b) return true;
  const year = date.getUTCFullYear();
  return [date, new Date(Date.UTC(year, 0, 1)), new Date(Date.UTC(year, 6, 1))].every(
    (d) => zoneTime(d, a) === zoneTime(d, b)
  );
}

export function buildTimestampView(
  date: Date,
  unit: string,
  now: Date,
  local: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): Extract<ToolView, { kind: "timestamp" }> {
  const rows = ZONES.map((zone) => ({ zone, value: zoneTime(date, zone) }));
  // The machine's own zone gets a row only when it is not one of the fixed zones or an alias of one.
  const zones = ZONES.some((z) => sameZone(z, local, date))
    ? rows
    : [{ zone: `${local} (this machine)`, value: zoneTime(date, local) }, ...rows];
  return {
    kind: "timestamp",
    seconds: Math.floor(date.getTime() / 1000),
    milliseconds: date.getTime(),
    iso: date.toISOString(),
    relative: relativeTime(date.getTime(), now.getTime()),
    weekday: new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" }).format(date),
    unit,
    zones
  };
}

// ---- Base64 that is a file rather than text ----

function hexDump(bytes: Buffer, limit = 512): string {
  const lines: string[] = [];
  for (let i = 0; i < Math.min(bytes.length, limit); i += 16) {
    const row = bytes.subarray(i, Math.min(i + 16, limit));
    const hex = [...row].map((x) => x.toString(16).padStart(2, "0")).join(" ");
    const ascii = [...row].map((x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : ".")).join("");
    lines.push(`${i.toString(16).padStart(6, "0")}  ${hex.padEnd(47)}  ${ascii}`);
  }
  if (bytes.length > limit) lines.push(`... ${bytes.length - limit} more bytes`);
  return lines.join("\n");
}

function binaryView(input: string): Extract<ToolView, { kind: "bytes" }> | undefined {
  const bytes = base64Bytes(input);
  if (!bytes || bytes.length === 0) return undefined;
  const type = fileTypeOf(bytes);
  if (!type && base64Decode(input).ok) return undefined;
  return {
    kind: "bytes",
    ...(type ?? { label: "Binary data", ext: "bin", image: false }),
    size: bytes.length,
    hexDump: hexDump(bytes),
    base64: bytes.toString("base64")
  };
}

// ---- Hashes, Base64, URL ----

function chipsFor(id: string, input: string, output: string): Chip[] | undefined {
  switch (id) {
    case "sha256":
    case "md5":
    case "sha512":
      return [
        { label: "Hex", value: output },
        { label: "Upper case", value: output.toUpperCase() },
        { label: "Base64", value: Buffer.from(output, "hex").toString("base64") },
        { label: "Bits", value: String(output.length * 4), copy: false }
      ];
    case "base64-encode":
      return [
        { label: "Standard", value: output },
        { label: "URL safe", value: output.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") },
        { label: "Bytes in", value: String(byteLength(input)), copy: false }
      ];
    case "base64-decode": {
      const bytes = base64Bytes(input) ?? Buffer.alloc(0);
      return [
        { label: "Text", value: output },
        { label: "Hex bytes", value: clip(bytes.toString("hex"), 1000) },
        { label: "Bytes", value: String(bytes.length), copy: false }
      ];
    }
    case "url-encode": {
      const chips: Chip[] = [{ label: "Component", value: output }];
      try {
        chips.push({ label: "Whole URL", value: encodeURI(input) });
      } catch {
        // A lone surrogate cannot be encoded as a whole URL; the component chip still applies.
      }
      return chips;
    }
    case "url-decode":
      return [
        { label: "Decoded", value: output },
        { label: "Characters", value: String(output.length), copy: false }
      ];
    default:
      return undefined;
  }
}

// ---- Entry point ----

function buildView(
  id: string,
  input: string,
  extra: string,
  text: string,
  options: Options,
  now: Date
): ToolView | undefined {
  switch (viewSpecFor(id).result) {
    case "json":
      return { kind: "json", value: JSON.parse(input), valid: true };
    case "jwt": {
      const r = decodeJwt(input, now);
      return r.ok ? buildJwtView(r.value, now) : undefined;
    }
    case "diff": {
      const lines = diffLines(input, extra, diffOptions(options));
      const s = diffSummary(lines);
      return { kind: "diff", rows: buildSideBySide(lines), added: s.added, removed: s.removed };
    }
    case "jsondiff": {
      const changes = compareJson(JSON.parse(input), JSON.parse(extra));
      return {
        kind: "jsondiff",
        changes: changes.map((c) => ({
          kind: c.kind,
          path: c.path,
          from: c.from === undefined ? undefined : clip(JSON.stringify(c.from)),
          to: c.to === undefined ? undefined : clip(JSON.stringify(c.to))
        }))
      };
    }
    case "timestamp": {
      const trimmed = input.trim() || String(now.getTime());
      if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
        const r = timestampToDate(trimmed);
        return r.ok ? buildTimestampView(r.value.date, r.value.unit, now) : undefined;
      }
      const r = dateToTimestamp(trimmed);
      return r.ok ? buildTimestampView(new Date(r.value.milliseconds), "milliseconds", now) : undefined;
    }
    case "magic":
      return buildMagicView(input);
    case "chips": {
      const chips = chipsFor(id, input, text);
      return chips && text ? { kind: "chips", chips } : undefined;
    }
    case "color":
    case "palette":
    case "tokens":
    case "table":
      return buildLabView(id, input, extra, options);
    default:
      return undefined;
  }
}

const STOP_NOTES: Record<MagicStop, string> = {
  done: "Stopped: nothing left to decode.",
  depth: "Stopped at the depth limit of 5 steps. Run Magic again on the result to go further.",
  binary: "Stopped: the next step would give binary data, not readable text.",
  loop: "Stopped: the next step would repeat an earlier result.",
  nothing: "No encoded layers found. The text is left as it is."
};

export function buildMagicView(input: string): Extract<ToolView, { kind: "magic" }> {
  const r = magicDecode(input);
  let previous = input;
  const steps = r.steps.map((s) => {
    const row = {
      op: s.op,
      toolId: s.toolId,
      toolLabel: findTransform(s.toolId)?.label ?? s.toolId,
      input: clip(previous, 20000),
      output: clip(s.output, 20000),
      clipped: previous.length > 20000 || s.output.length > 20000
    };
    previous = s.output;
    return row;
  });
  return {
    kind: "magic",
    chain: describeChain(r),
    steps,
    stopped: r.stopped,
    note:
      steps.length === 0 && r.finalKind === "json"
        ? "Already valid JSON, so there are no encoded layers."
        : STOP_NOTES[r.stopped],
    finalKind: r.finalKind
  };
}

function diffOptions(options: Options): DiffOptions {
  return { ignoreWhitespace: options.ignoreWhitespace === true, ignoreCase: options.ignoreCase === true };
}

function indentFor(options: Options): number | "\t" {
  return options.indent === "tab" ? "\t" : options.indent === "4" ? 4 : 2;
}

// Text for the diff tool when the user switched on an option. Same shape as the plain transform.
function diffText(input: string, extra: string, options: Options): string {
  const opts = diffOptions(options);
  const s = diffSummary(diffLines(input, extra, opts));
  if (!s.added && !s.removed) return "No differences.";
  return `+${s.added}  -${s.removed}\n\n${unifiedDiff(input, extra, opts)}`;
}

// Runs a transform and builds the view data for the tool. The view is an extra: when it cannot be built
// the plain text result still comes back, so every tool keeps working.
export function runToolbox(
  id: string,
  input: string,
  extra = "",
  options: Options = {},
  now = new Date()
): ToolboxResult {
  const started = performance.now();
  const inputBytes = byteLength(input) + byteLength(extra);
  const finish = <T extends object>(r: T): T & { ms: number; inputBytes: number } => ({
    ...r,
    ms: Math.round((performance.now() - started) * 10) / 10,
    inputBytes
  });

  // The Color and Data Lab tools read their options directly (purpose, formats, language).
  const file = id === "base64-decode" ? binaryView(input) : undefined;
  if (file) {
    const text = `${file.label}, ${file.size} bytes`;
    return finish({ ok: true as const, text, view: file, outputBytes: file.size });
  }
  let result = runLabTool(id, input, extra, options) ?? runTransform(id, input, extra);
  if (result.ok && id === "json-format" && options.indent !== undefined) {
    const f = formatJson(input, indentFor(options));
    if (f.ok) result = { ok: true, text: f.text };
  }
  if (result.ok && id === "text-compare" && (options.ignoreWhitespace || options.ignoreCase)) {
    result = { ok: true, text: diffText(input, extra, options) };
  }

  if (!result.ok) {
    const location = id.startsWith("json-") && id !== "json-diff" ? jsonErrorLocation(input) : undefined;
    return finish({ ok: false as const, message: result.message, location });
  }

  let view: ToolView | undefined;
  try {
    view = buildView(id, input, extra, result.text, options, now);
  } catch {
    view = undefined;
  }
  return finish({ ok: true as const, text: result.text, view, outputBytes: byteLength(result.text) });
}
