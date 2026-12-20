// Turns a raw HttpResult into plain data for the panel: status, headers, cookies, timings and a body view.
// Response bodies are untrusted: this module only classifies and decodes them. The panel shows them as text.

import { getHeader } from "./prepare";
import { HttpResult, Timings } from "./send";

export interface CookieRow {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: string;
  maxAge?: string;
  sameSite?: string;
  secure: boolean;
  httpOnly: boolean;
}

export type BodyView =
  | { kind: "empty" }
  | { kind: "json"; value: unknown; text: string; pretty: string }
  | { kind: "text"; text: string; pretty?: string; lang: "html" | "xml" | "text" }
  | { kind: "image"; dataUri: string; mime: string }
  | { kind: "binary"; hex: string };

export interface ResponseView {
  status: number;
  statusText: string;
  family: "1xx" | "2xx" | "3xx" | "4xx" | "5xx" | "other";
  httpVersion: string;
  contentType: string;
  size: number; // bytes received (after decompression)
  declaredLength?: number;
  truncated: boolean;
  finalUrl: string;
  redirects: HttpResult["redirects"];
  headers: [string, string][];
  cookies: CookieRow[];
  timings: Timings;
  body: BodyView;
}

export function statusFamily(code: number): ResponseView["family"] {
  if (code >= 100 && code < 200) return "1xx";
  if (code >= 200 && code < 300) return "2xx";
  if (code >= 300 && code < 400) return "3xx";
  if (code >= 400 && code < 500) return "4xx";
  if (code >= 500 && code < 600) return "5xx";
  return "other";
}

export function parseSetCookie(value: string): CookieRow {
  const parts = value.split(";").map((p) => p.trim());
  const first = parts.shift() ?? "";
  const eq = first.indexOf("=");
  const row: CookieRow = {
    name: eq < 0 ? first : first.slice(0, eq),
    value: eq < 0 ? "" : first.slice(eq + 1),
    secure: false,
    httpOnly: false
  };
  for (const p of parts) {
    const i = p.indexOf("=");
    const k = (i < 0 ? p : p.slice(0, i)).toLowerCase();
    const v = i < 0 ? "" : p.slice(i + 1);
    if (k === "domain") row.domain = v;
    else if (k === "path") row.path = v;
    else if (k === "expires") row.expires = v;
    else if (k === "max-age") row.maxAge = v;
    else if (k === "samesite") row.sameSite = v;
    else if (k === "secure") row.secure = true;
    else if (k === "httponly") row.httpOnly = true;
  }
  return row;
}

export function cookiesFrom(headers: [string, string][]): CookieRow[] {
  return headers.filter(([k]) => k.toLowerCase() === "set-cookie").map(([, v]) => parseSetCookie(v));
}

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);
const RAW_TEXT = new Set(["script", "style", "pre", "textarea"]);

// Tolerant indenter for HTML and XML. It never executes or fetches anything; it only re-flows text.
export function prettyMarkup(src: string, html: boolean): string | undefined {
  if (src.length > 1_000_000) return undefined;
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<![\s\S]*?>|<\/[^>]+>|<[^<>]+>|[^<]+|</g;
  const tokens = src.match(re) ?? [];
  const lines: string[] = [];
  let depth = 0;
  let raw: string | undefined;
  let rawBuf = "";
  for (const tok of tokens) {
    if (raw) {
      const close = new RegExp(`^</${raw}\\s*>`, "i");
      if (close.test(tok)) {
        if (rawBuf.trim()) lines.push("  ".repeat(depth) + rawBuf.trim());
        rawBuf = "";
        raw = undefined;
        depth = Math.max(0, depth - 1);
        lines.push("  ".repeat(depth) + tok.trim());
      } else rawBuf += tok;
      continue;
    }
    const t = tok.trim();
    if (t === "") continue;
    if (t.startsWith("</")) {
      depth = Math.max(0, depth - 1);
      lines.push("  ".repeat(depth) + t);
    } else if (t.startsWith("<") && !/^<[!?]/.test(t)) {
      const name = (/^<([^\s/>]+)/.exec(t)?.[1] ?? "").toLowerCase();
      lines.push("  ".repeat(depth) + t);
      const selfClosing = t.endsWith("/>") || (html && VOID.has(name));
      if (!selfClosing) {
        depth++;
        if (html && RAW_TEXT.has(name)) raw = name;
      }
    } else {
      lines.push("  ".repeat(depth) + t.replace(/\s+/g, " "));
    }
  }
  return lines.join("\n");
}

const IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
  "image/avif"
]);

function decodeText(buf: Buffer, contentType: string): string {
  const cs = /charset\s*=\s*"?([\w.:-]+)"?/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(cs).decode(buf);
  } catch {
    return new TextDecoder("utf-8").decode(buf);
  }
}

function looksBinary(buf: Buffer): boolean {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

export function hexPreview(buf: Buffer, max = 256): string {
  const rows: string[] = [];
  for (let i = 0; i < Math.min(buf.length, max); i += 16) {
    const slice = buf.subarray(i, i + 16);
    const hex = [...slice].map((b) => b.toString(16).padStart(2, "0")).join(" ");
    const ascii = [...slice].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : ".")).join("");
    rows.push(`${i.toString(16).padStart(8, "0")}  ${hex.padEnd(47)}  ${ascii}`);
  }
  return rows.join("\n");
}

export function buildBodyView(body: Buffer, contentTypeHeader: string, truncated: boolean): BodyView {
  if (body.length === 0) return { kind: "empty" };
  const ct = contentTypeHeader.toLowerCase();
  const mime = ct.split(";")[0].trim();
  if (IMAGE_TYPES.has(mime) && !truncated) {
    return { kind: "image", dataUri: `data:${mime};base64,${body.toString("base64")}`, mime };
  }
  if (IMAGE_TYPES.has(mime)) return { kind: "binary", hex: hexPreview(body) }; // cut off, so it cannot be previewed
  const textual =
    mime.startsWith("text/") || /json|xml|javascript|html|x-www-form-urlencoded|yaml|csv|svg/.test(mime) || mime === "";
  if (!textual && looksBinary(body)) return { kind: "binary", hex: hexPreview(body) };
  if (textual && looksBinary(body)) return { kind: "binary", hex: hexPreview(body) };
  const text = decodeText(body, ct);
  const jsonish = /json/.test(mime) || ((mime === "" || mime === "text/plain") && /^\s*[[{]/.test(text));
  if (jsonish) {
    try {
      const value: unknown = JSON.parse(text);
      return { kind: "json", value, text, pretty: JSON.stringify(value, null, 2) };
    } catch {
      /* not valid JSON (or cut off): show as text */
    }
  }
  const html = /html/.test(mime) || (mime === "" && /^\s*<(!doctype html|html)/i.test(text));
  const xml = !html && (/xml/.test(mime) || /^\s*<\?xml/i.test(text));
  if (html || xml) {
    return {
      kind: "text",
      text,
      pretty: truncated ? undefined : prettyMarkup(text, html),
      lang: html ? "html" : "xml"
    };
  }
  return { kind: "text", text, lang: "text" };
}

export function buildResponseView(r: HttpResult): ResponseView {
  const contentType = getHeader(r.headers, "content-type") ?? "";
  return {
    status: r.status,
    statusText: r.statusText,
    family: statusFamily(r.status),
    httpVersion: r.httpVersion,
    contentType,
    size: r.body.length,
    declaredLength: r.declaredLength,
    truncated: r.truncated,
    finalUrl: r.finalUrl,
    redirects: r.redirects,
    headers: r.headers,
    cookies: cookiesFrom(r.headers),
    timings: r.timings,
    body: buildBodyView(r.body, contentType, r.truncated)
  };
}

// File extension suggestion for "Save response".
export function extensionFor(contentType: string): string {
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (/json/.test(mime)) return "json";
  if (/html/.test(mime)) return "html";
  if (/xml/.test(mime)) return "xml";
  if (mime === "image/png") return "png";
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/gif") return "gif";
  if (mime === "image/webp") return "webp";
  if (mime === "text/csv") return "csv";
  if (mime.startsWith("text/")) return "txt";
  return "bin";
}
