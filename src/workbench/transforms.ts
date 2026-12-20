// Transforms offered by the Workbench panel. Pure functions: text in, text or error out.
// No VS Code imports, so every transform is unit tested.

import { base64Encode, base64Decode } from "../tools/encoding/base64";
import { urlEncode, urlDecode } from "../tools/encoding/url";
import { htmlEncode, htmlDecode, textToHex, hexToText } from "../tools/encoding/conversion";
import { formatJson, minifyJson, validateJson } from "../tools/json/format";
import { escapeJsonString, unescapeJsonString } from "../tools/json/utilities";
import { formatSql } from "../tools/developer/utilities";
import { formatXml as formatXmlStrict } from "../tools/developer/references";
import {
  removeDuplicateLines,
  sortLines,
  trimLines,
  reverseLines,
  removeEmptyLines,
  countStats
} from "../tools/text/textUtils";
import { hashText } from "../tools/generators/hash";
import { unicodeEscape, unicodeUnescape, textToBinary, binaryToText } from "../tools/encoding/conversion";
import { jsonToCsv, csvToJson, jsonPath } from "../tools/json/utilities";
import { jsonToTypeScript } from "../tools/json/toTs";
import { compareJsonText } from "../tools/json/compare";
import { diffLines, diffSummary, unifiedDiff, MAX_LINES } from "../tools/text/diff";
import { findMatches } from "../tools/regex/playground";
import { decodeJwt, claimDates } from "../tools/developer/jwt";
import { timestampToDate, dateToTimestamp, formatUtc } from "../tools/encoding/timestamps";
import { describeCron, nextRuns, permsFromOctal, permsFromSymbolic } from "../tools/developer/utilities";
import { HTTP_STATUS, MIME_TYPES } from "../tools/developer/references";
import { generateUuids } from "../tools/generators/uuid";
import { generateUlids } from "../tools/generators/ulid";
import { generatePassword, loremIpsum } from "../tools/generators/generators";
import { MAGIC_TRANSFORMS } from "./magicTransforms";
import { LAB_TRANSFORMS } from "../lab/transforms";

export type TransformResult = { ok: true; text: string } | { ok: false; message: string };
export type Group =
  | "Encode"
  | "Format"
  | "Convert"
  | "Compare"
  | "Text"
  | "Inspect"
  | "Generate"
  | "Hash"
  | "Escape"
  | "Magic"
  | "Color"
  | "Data";

export interface Transform {
  id: string;
  label: string;
  group: Group;
  run: (input: string, extra?: string) => TransformResult;
  hint?: string; // placeholder for the input
  extra?: string; // label of a second input, when the tool needs one
  generator?: boolean; // the input is optional and the result changes each run
}

const plain =
  (fn: (x: string) => string) =>
  (x: string): TransformResult => ({ ok: true, text: fn(x) });

export const TRANSFORMS: readonly Transform[] = [
  { id: "base64-encode", label: "Base64 encode", group: "Encode", run: base64Encode },
  { id: "base64-decode", label: "Base64 decode", group: "Encode", run: base64Decode },
  { id: "url-encode", label: "URL encode (component)", group: "Encode", run: (x) => urlEncode(x, "component") },
  { id: "url-decode", label: "URL decode", group: "Encode", run: (x) => urlDecode(x) },
  { id: "html-encode", label: "HTML entities encode", group: "Encode", run: htmlEncode },
  { id: "html-decode", label: "HTML entities decode", group: "Encode", run: htmlDecode },
  { id: "hex-encode", label: "Text to hex", group: "Encode", run: textToHex },
  { id: "hex-decode", label: "Hex to text", group: "Encode", run: hexToText },

  { id: "unicode-encode", label: "Unicode escape", group: "Encode", run: unicodeEscape },
  { id: "unicode-decode", label: "Unicode unescape", group: "Encode", run: unicodeUnescape },
  { id: "binary-encode", label: "Text to binary", group: "Encode", run: textToBinary },
  { id: "binary-decode", label: "Binary to text", group: "Encode", run: binaryToText },

  { id: "json-to-ts", label: "JSON to TypeScript", group: "Convert", run: (x) => jsonToTypeScript(x) },
  { id: "json-to-csv", label: "JSON to CSV", group: "Convert", run: jsonToCsv },
  { id: "csv-to-json", label: "CSV to JSON", group: "Convert", run: csvToJson },
  {
    id: "json-path",
    label: "JSONPath query",
    group: "Convert",
    extra: "Path, such as $.items[0].name",
    run: (x, p) => jsonPath(x, p || "$")
  },

  {
    id: "text-compare",
    label: "Text diff",
    group: "Compare",
    hint: "Original text",
    extra: "Changed text",
    run: (a, b = "") => {
      if (Math.max(a.split("\n").length, b.split("\n").length) > MAX_LINES) {
        return { ok: false, message: `The diff is limited to ${MAX_LINES} lines per side.` };
      }
      const s = diffSummary(diffLines(a, b));
      if (!s.added && !s.removed) return { ok: true, text: "No differences." };
      return { ok: true, text: `+${s.added}  -${s.removed}\n\n${unifiedDiff(a, b)}` };
    }
  },
  {
    id: "json-diff",
    label: "JSON compare",
    group: "Compare",
    hint: "First JSON",
    extra: "Second JSON",
    run: (a, b = "") => {
      const r = compareJsonText(a, b);
      if (r.error) return { ok: false, message: r.error };
      return { ok: true, text: r.changes?.length ? JSON.stringify(r.changes, null, 2) : "No differences." };
    }
  },
  {
    id: "regex-test",
    label: "Regex tester",
    group: "Inspect",
    hint: "Text to search",
    extra: "Pattern (flags g and m)",
    run: (text, pattern = "") => {
      if (!pattern) return { ok: true, text: "" };
      const r = findMatches({ pattern, flags: "gm", text });
      if (r.error) return { ok: false, message: r.error };
      const lines = r.matches.map((m, i) => `${i + 1}. at ${m.index}: ${m.match}`);
      return { ok: true, text: [`${r.matches.length}${r.truncated ? "+" : ""} matches`, ...lines].join("\n") };
    }
  },
  {
    id: "jwt-decode",
    label: "JWT decode",
    group: "Inspect",
    hint: "Paste a token. The signature is not checked.",
    run: (x) => {
      const r = decodeJwt(x);
      if (!r.ok) return r;
      const dates = claimDates(r.value.payload);
      return { ok: true, text: `Signature NOT verified\n\n${JSON.stringify({ ...r.value, dates }, null, 2)}` };
    }
  },
  {
    id: "timestamp",
    label: "Timestamp converter",
    group: "Inspect",
    hint: "Unix time or a date. Empty means now.",
    generator: true,
    run: (x) => {
      const input = x.trim() || String(Date.now());
      let date: Date;
      if (/^-?\d+$/.test(input)) {
        const r = timestampToDate(input);
        if (!r.ok) return r;
        date = r.value.date;
      } else {
        const r = dateToTimestamp(input);
        if (!r.ok) return r;
        date = new Date(r.value.milliseconds);
      }
      const { iso, readable } = formatUtc(date);
      return {
        ok: true,
        text: `Seconds: ${Math.floor(date.getTime() / 1000)}\nMilliseconds: ${date.getTime()}\nISO: ${iso}\nUTC: ${readable}`
      };
    }
  },
  {
    id: "cron",
    label: "Cron",
    group: "Inspect",
    hint: "Build a schedule or paste one to have it explained",
    run: (x) => {
      const r = nextRuns(x, new Date(), 5);
      if (!r.ok) return r;
      return { ok: true, text: `${describeCron(x)}\n\nNext runs:\n${r.runs.map((d) => d.toString()).join("\n")}` };
    }
  },
  {
    id: "permissions",
    label: "Unix permissions",
    group: "Inspect",
    hint: "755 or rwxr-xr-x",
    run: (x) => {
      if (/^\d+$/.test(x.trim())) {
        const r = permsFromOctal(x.trim());
        return r.ok ? { ok: true, text: r.symbolic } : r;
      }
      const r = permsFromSymbolic(x.trim());
      return r.ok ? { ok: true, text: r.octal } : r;
    }
  },
  {
    id: "http-mime",
    label: "HTTP status and MIME types",
    group: "Inspect",
    hint: "Search, such as 404 or json",
    generator: true,
    run: (x) => {
      const q = x.trim().toLowerCase();
      const rows = [
        ...HTTP_STATUS.map((s) => `${s.code} ${s.name}: ${s.meaning}`),
        ...MIME_TYPES.map((m) => `${m.ext}  ${m.mime}  (${m.use})`)
      ].filter((r) => r.toLowerCase().includes(q));
      return { ok: true, text: rows.join("\n") || "No match." };
    }
  },

  {
    id: "uuid",
    label: "UUID v4",
    group: "Generate",
    generator: true,
    hint: "How many (default 5)",
    run: (x) => ({ ok: true, text: generateUuids({ count: Number(x) || 5 }).join("\n") })
  },
  {
    id: "ulid",
    label: "ULID",
    group: "Generate",
    generator: true,
    hint: "How many (default 5)",
    run: (x) => ({ ok: true, text: generateUlids(Number(x) || 5).join("\n") })
  },
  {
    id: "password",
    label: "Password",
    group: "Generate",
    generator: true,
    hint: "Length (default 20)",
    run: (x) => {
      const r = generatePassword({ length: Number(x) || 20, upper: true, lower: true, digits: true, symbols: true });
      return typeof r === "string" ? { ok: true, text: r } : { ok: false, message: r.error };
    }
  },
  {
    id: "lorem",
    label: "Lorem ipsum",
    group: "Generate",
    generator: true,
    hint: "Words (default 50)",
    run: (x) => ({ ok: true, text: loremIpsum(Number(x) || 50) })
  },

  { id: "json-format", label: "JSON format", group: "Format", run: (x) => formatJson(x) },
  { id: "json-minify", label: "JSON minify", group: "Format", run: (x) => minifyJson(x) },
  {
    id: "json-validate",
    label: "JSON validate",
    group: "Format",
    run: (x) => {
      const r = validateJson(x);
      return r.ok ? { ok: true, text: "Valid JSON." } : { ok: false, message: r.message };
    }
  },
  { id: "sql-format", label: "SQL format", group: "Format", run: plain(formatSql) },
  { id: "xml-format", label: "XML format and validate", group: "Format", run: (x) => formatXmlStrict(x) },

  { id: "sort-lines", label: "Sort lines", group: "Text", run: plain((x) => sortLines(x)) },
  { id: "reverse-lines", label: "Reverse lines", group: "Text", run: plain(reverseLines) },
  { id: "dedupe-lines", label: "Remove duplicate lines", group: "Text", run: plain((x) => removeDuplicateLines(x)) },
  { id: "trim-lines", label: "Trim each line", group: "Text", run: plain(trimLines) },
  { id: "remove-empty-lines", label: "Remove empty lines", group: "Text", run: plain(removeEmptyLines) },
  { id: "uppercase", label: "Uppercase", group: "Text", run: plain((x) => x.toUpperCase()) },
  { id: "lowercase", label: "Lowercase", group: "Text", run: plain((x) => x.toLowerCase()) },

  { id: "sha256", label: "SHA-256", group: "Hash", run: plain((x) => hashText(x, "sha256")) },
  { id: "md5", label: "MD5", group: "Hash", run: plain((x) => hashText(x, "md5")) },
  { id: "sha512", label: "SHA-512", group: "Hash", run: plain((x) => hashText(x, "sha512")) },

  { id: "json-escape", label: "Escape as JSON string", group: "Escape", run: plain(escapeJsonString) },
  { id: "json-unescape", label: "Unescape JSON string", group: "Escape", run: (x) => unescapeJsonString(x) },

  {
    id: "count",
    label: "Count characters, words and lines",
    group: "Inspect",
    run: plain((x) => {
      const s = countStats(x);
      return `Characters: ${s.characters}\nWords: ${s.words}\nLines: ${s.lines}`;
    })
  },
  ...MAGIC_TRANSFORMS,
  ...LAB_TRANSFORMS
];

export function findTransform(id: string): Transform | undefined {
  return TRANSFORMS.find((t) => t.id === id);
}

// Keeps the output readable for very large results in the webview.
export const MAX_OUTPUT_CHARS = 2_000_000;

export function runTransform(id: string, input: string, extra = ""): TransformResult {
  const t = findTransform(id);
  if (!t) return { ok: false, message: `Unknown transform: ${id}` };
  if (input.length + extra.length > MAX_OUTPUT_CHARS)
    return { ok: false, message: "Input is too large for the workbench (over 2 million characters)." };
  try {
    return t.run(input, extra);
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Transform failed." };
  }
}
