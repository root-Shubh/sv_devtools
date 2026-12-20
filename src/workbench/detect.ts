// Smart detection: looks at text and ranks the Toolbox tools that fit it. Pure, offline, no VS Code imports.
// Every check is a cheap shape test first, so 100 kB of text is classified in a few milliseconds.

import { magicDecode, describeChain, isPrintable } from "./magic";
import { base64Bytes, base64Decode, fileTypeOf } from "../tools/encoding/base64";
import { findTransform } from "./transforms";

export interface Candidate {
  toolId: string;
  confidence: number; // 0 to 1
  reason: string;
  input?: string; // text to put in the tool instead of the pasted text
  extra?: string; // text for the tool's second input
}

// Only this much of the text is examined.
export const MAX_DETECT_CHARS = 2_000_000;
const MAX_CANDIDATES = 6;

const round = (n: number): number => Math.round(n * 100) / 100;
const lines = (s: string): string[] => s.split(/\r?\n/).filter((l) => l.trim() !== "");

function tryJson(s: string): unknown | undefined {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
}

function validIpv4(s: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(s);
  if (!m) return false;
  if (m.slice(1, 5).some((o) => Number(o) > 255 || (o.length > 1 && o[0] === "0"))) return false;
  return m[5] === undefined || Number(m[5]) <= 32;
}

function validIpv6(s: string): boolean {
  const m = /^([0-9a-fA-F:.]+)(?:\/(\d{1,3}))?$/.exec(s);
  if (!m || (m[2] !== undefined && Number(m[2]) > 128)) return false;
  const addr = m[1];
  if ((addr.match(/:/g) ?? []).length < 2 || /:::/.test(addr)) return false;
  const doubles = addr.split("::").length - 1;
  if (doubles > 1) return false;
  const groups = addr.split(":").filter((g) => g !== "");
  if (groups.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g) && !/^\d+\.\d+\.\d+\.\d+$/.test(g))) return false;
  return doubles === 1 ? groups.length <= 8 : groups.length === 8;
}

function looksCron(s: string): boolean {
  const f = s.trim().split(/\s+/);
  if (f.length !== 5 && f.length !== 6) return false;
  const numeric = /^[\d*,/\-?]+$/;
  const loose = /^[\d*,/\-?A-Za-z#LW]+$/;
  return (
    f.slice(0, 3).every((x) => numeric.test(x)) &&
    f.slice(3).every((x) => loose.test(x)) &&
    f.some((x) => /[*/]/.test(x) || /\d/.test(x))
  );
}

const SQL_START =
  /^\s*(?:select\b|insert\s+into\b|update\b|delete\s+from\b|create\s+(?:or\s+replace\s+)?(?:table|index|view|unique)\b|alter\s+table\b|drop\s+(?:table|index|view)\b|with\s+\w+\s+as\b|merge\s+into\b)/i;
const SQL_PART = /\b(?:from|where|set|values|into|join|table|group\s+by|order\s+by|as)\b/i;

// Only the first 20,000 characters (without a cut-off last line) are looked at when judging tables and YAML.
function sampleLines(s: string): string {
  if (s.length <= 20_000) return s;
  const cut = s.slice(0, 20_000);
  return cut.slice(0, Math.max(cut.lastIndexOf("\n"), 0));
}

function delimiterOf(ls: string[]): string | undefined {
  for (const d of [",", "\t", ";", "|"]) {
    const counts = ls.map((l) => l.split(d).length - 1);
    const first = counts[0];
    if (first >= 1 && counts.filter((c) => c === first).length >= Math.ceil(ls.length * 0.8)) return d;
  }
  return undefined;
}

export function detect(text: string): Candidate[] {
  const raw = text.length > MAX_DETECT_CHARS ? text.slice(0, MAX_DETECT_CHARS) : text;
  const s = raw.trim();
  if (s.length === 0) return [];
  const out: Candidate[] = [];
  const add = (toolId: string, confidence: number, reason: string, more: Partial<Candidate> = {}): void => {
    out.push({ toolId, confidence: round(confidence), reason, ...more });
  };
  const oneLine = !/\r?\n/.test(s);
  const first = s[0];

  // JSON
  if (first === "{" || first === "[") {
    const v = tryJson(s);
    if (v !== undefined) add("json-format", 0.97, Array.isArray(v) ? "Valid JSON array" : "Valid JSON object");
    else add("json-format", 0.55, "Looks like JSON but has a syntax error");
  } else if (first === '"' && s.length > 1 && s[s.length - 1] === '"' && typeof tryJson(s) === "string") {
    add("json-unescape", 0.8, "JSON string literal");
  }

  // JWT
  const jwt = /^(?:Bearer\s+)?(eyJ[\w-]{2,})\.([\w-]{2,})\.([\w-]*)$/.exec(s);
  if (jwt) {
    let header: unknown;
    try {
      const b = jwt[1].replace(/-/g, "+").replace(/_/g, "/");
      header = tryJson(Buffer.from(b + "=".repeat((4 - (b.length % 4)) % 4), "base64").toString("utf8"));
    } catch {
      header = undefined;
    }
    const ok = typeof header === "object" && header !== null && ("alg" in header || "typ" in header);
    add(
      "jwt-decode",
      ok ? 0.98 : 0.5,
      ok ? "JSON Web Token (header decodes)" : "Three dotted parts that start like a JWT"
    );
  }

  if (oneLine) {
    const compact = s.replace(/\s+/g, "");

    // Query string or URL with a query
    const query = s.replace(/^\?/, "");
    if (/^[^\s=&?#]+=[^\s&=]*(?:&[^\s=&]+(?:=[^\s&=]*)?)*$/.test(query) && !/^[A-Za-z0-9+/]+={1,2}$/.test(s)) {
      add("query-to-json", 0.85, "Query string with key=value pairs");
    } else if (/^[a-z][a-z0-9+.-]*:\/\/[^\s?#]*\?[^\s#]+/i.test(s)) {
      add("query-to-json", 0.7, "URL with a query string");
    }

    // Percent encoding
    const pct = (s.length > 10_000 ? s.slice(0, 10_000) : s).match(/%[0-9A-Fa-f]{2}/g);
    if (pct)
      add(
        "url-decode",
        Math.min(0.9, 0.55 + pct.length * 0.05),
        `Percent-encoded text (${pct.length} escape${pct.length === 1 ? "" : "s"})`
      );

    // Hex
    if (/^(?:0x)?(?:[0-9a-fA-F]{2}){4,}$/.test(s) || /^(?:[0-9a-fA-F]{2}[ :,-]){3,}[0-9a-fA-F]{2}$/.test(s)) {
      const bytes = s.replace(/^0x/i, "").replace(/[ :,-]/g, "");
      const text8 = Buffer.from(bytes, "hex").toString("utf8");
      if (isPrintable(text8) && !/^\d+$/.test(s)) add("hex-decode", 0.82, "Hex bytes that spell readable text");
      else add("hex-decode", 0.3, "Hex digits, but not readable text");
    }

    // Base64 and base64url
    if (compact.length >= 8 && /^[A-Za-z0-9+/_-]+={0,2}$/.test(compact) && !/^\d+$/.test(compact) && !jwt) {
      const urlSafe = /[-_]/.test(compact) && !/[+/]/.test(compact);
      // Long text is judged by its first 4096 characters, which keeps detection fast.
      const r =
        compact.length % 4 === 1
          ? { ok: false as const, message: "" }
          : base64Decode(compact.length > 8192 ? compact.slice(0, 4096) : compact);
      if (r.ok && isPrintable(r.text)) {
        const inner = compact.length % 4 === 0 || urlSafe ? magicDecode(r.text, 1) : undefined;
        const double = inner !== undefined && inner.steps.length > 0 && inner.steps[0].toolId === "base64-decode";
        add(
          "base64-decode",
          double ? 0.9 : urlSafe ? 0.8 : 0.85,
          double
            ? "Base64 inside Base64 (double encoded)"
            : urlSafe
              ? "base64url (URL-safe alphabet) text"
              : "Base64 text"
        );
      } else if (
        r.ok === false &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(compact) &&
        compact.length % 4 === 0 &&
        compact.length >= 16
      ) {
        add("base64-decode", 0.3, "Base64 alphabet, but the bytes are not UTF-8 text");
      }
    }

    // A data URI or Base64 that starts like a known file, such as an image
    const head = /^data:[^,]{0,200};base64,/i.exec(s)?.[0] ?? "";
    const start = s.slice(head.length, head.length + 64).replace(/\s+/g, "");
    const type =
      start.length >= 16 ? fileTypeOf(base64Bytes(start.slice(0, start.length & ~3)) ?? Buffer.alloc(0)) : undefined;
    if (type) add("base64-decode", 0.95, `Base64 of a file: ${type.label}`);

    // Numbers and dates
    if (/^-?\d{9,10}$/.test(s)) add("timestamp", 0.9, "Unix time in seconds");
    else if (/^-?\d{12,13}$/.test(s)) add("timestamp", 0.9, "Unix time in milliseconds");
    else if (/^\d{11}$/.test(s)) add("timestamp", 0.45, "Possibly Unix time");
    if (/^\d{9,13}$/.test(s)) add("epoch-to-iso", 0.7, "Epoch number that converts to an ISO date");
    if (
      /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(s) &&
      !Number.isNaN(Date.parse(s.length === 10 ? s + "T00:00:00Z" : s))
    ) {
      add("timestamp", 0.9, "ISO 8601 date");
    } else if (/^[A-Z][a-z]{2}, \d{1,2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} (?:GMT|UTC|[+-]\d{4})$/.test(s)) {
      add("timestamp", 0.75, "HTTP or RFC 2822 date");
    }

    // Identifiers
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) add("id-inspect", 0.95, "UUID");
    else if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(s)) add("id-inspect", 0.8, "ULID");

    if (looksCron(s)) add("cron", 0.85, "Cron expression");

    // Colours
    if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(s) || /^(?:rgba?|hsla?)\(\s*[\d.%\s,/-]+\)$/i.test(s)) {
      add("color", 0.9, "CSS colour");
    }

    // Network and versions
    if (validIpv4(s)) add("ip-inspect", 0.9, s.includes("/") ? "IPv4 network (CIDR)" : "IPv4 address");
    else if (validIpv6(s)) add("ip-inspect", 0.85, s.includes("/") ? "IPv6 network (CIDR)" : "IPv6 address");
    if (/^[v^~]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(s))
      add("semver-inspect", 0.85, "Semantic version");

    // Regex literal
    const rx = /^\/((?:\\.|[^/\\\n])+)\/([dgimsuvy]*)$/.exec(s);
    if (rx && /[\\[(*+?^$|{]/.test(rx[1])) {
      try {
        new RegExp(rx[1], rx[2].replace(/[^dgimsuy]/g, ""));
        add("regex-test", 0.7, "Regular expression literal", { input: "", extra: rx[1] });
      } catch {
        // Not a valid pattern, so it is just a path or text.
      }
    }
  }

  // Email lists
  {
    const parts = s.length > 20_000 ? [] : s.split(/[\s,;]+/).filter(Boolean);
    if (
      parts.length > 0 &&
      parts.length <= 5000 &&
      parts.every((p) => /^[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}$/.test(p.replace(/^<|>$/g, "")))
    ) {
      add(
        "email-list",
        parts.length > 1 ? 0.8 : 0.7,
        parts.length > 1 ? `List of ${parts.length} email addresses` : "Email address"
      );
    }
  }

  // cURL command
  if (/^curl\s/i.test(s)) add("curl-parse", 0.95, "cURL command line");

  // Markup and queries
  if (first === "<" && s[s.length - 1] === ">") {
    if (/^<\?xml\b/i.test(s)) add("xml-format", 0.92, "XML document");
    else if (/^<!doctype html|^<html[\s>]/i.test(s)) add("xml-format", 0.7, "HTML page (formats only if well-formed)");
    else if (/^<([A-Za-z][\w:.-]*)(?:\s[^>]*)?>[\s\S]*<\/\1\s*>$|^<[A-Za-z][^>]*\/>$/.test(s))
      add("xml-format", 0.8, "XML or HTML element");
  }
  if (SQL_START.test(s) && (SQL_PART.test(s) || s.length > 40)) add("sql-format", 0.9, "SQL statement");

  // Escapes
  if (/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/.test(s)) add("html-decode", 0.6, "HTML entities");
  if (/\\u[0-9a-fA-F]{4}/.test(s)) add("unicode-decode", 0.65, "Unicode escape sequences");

  // Tables and config text
  const ls = lines(sampleLines(s)).slice(0, 200); // the first 200 rows are enough to judge a table
  if (ls.length >= 2 && first !== "{" && first !== "[" && first !== "<" && !SQL_START.test(s) && !/^curl\s/i.test(s)) {
    const d = delimiterOf(ls);
    if (d)
      add(
        "csv-to-json",
        d === "," || d === "\t" ? 0.7 : 0.55,
        `Delimited table (${d === "\t" ? "tab" : d} separated, ${ls.length} rows)`
      );
    const keyLine = /^\s*(?:-\s+)?["']?[\w.\- ]+["']?\s*:(?:\s+\S.*|\s*)$/;
    const body = ls.filter((l) => !/^\s*#/.test(l) && l.trim() !== "---");
    const hits = body.filter((l) => keyLine.test(l) || /^\s*-\s+\S/.test(l)).length;
    if (body.length >= 2 && hits >= body.length * 0.7 && hits >= 2 && !d) {
      add("yaml-to-json", /^---\s*$/m.test(s) ? 0.78 : 0.68, "YAML-style key: value lines");
    }
  } else if (oneLine && /^[\w.-]+:\s+\S/.test(s) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(s) && !SQL_START.test(s) && !jwt) {
    add("yaml-to-json", 0.35, "A single YAML-style key: value line");
  }

  // Layered encodings
  if (
    s.length <= 20_000 &&
    out.some(
      (c) =>
        c.confidence >= 0.5 && (c.toolId === "base64-decode" || c.toolId === "url-decode" || c.toolId === "hex-decode")
    )
  ) {
    const m = magicDecode(s);
    if (m.steps.length >= 2) add("magic", 0.92, `Layered: ${describeChain(m)}`);
  }

  // Best per tool, then rank.
  const best = new Map<string, Candidate>();
  for (const c of out) {
    const prev = best.get(c.toolId);
    if (!prev || c.confidence > prev.confidence) best.set(c.toolId, c);
  }
  return [...best.values()].sort((a, b) => b.confidence - a.confidence).slice(0, MAX_CANDIDATES);
}

export interface Suggestion extends Candidate {
  label: string;
}

// The candidates that the Toolbox can actually open, with the tool name attached.
export function suggestTools(text: string): Suggestion[] {
  const out: Suggestion[] = [];
  for (const c of detect(text)) {
    const t = findTransform(c.toolId);
    if (t) out.push({ ...c, label: t.label });
  }
  return out;
}
