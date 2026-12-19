// Turns a resolved RequestSpec into what is sent: final URL, headers (auth folded in), and a body description.

import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { KV, PreparedBody, PreparedRequest, RequestSpec } from "./types";

export function hasHeader(headers: [string, string][], name: string): boolean {
  const n = name.toLowerCase();
  return headers.some(([k]) => k.toLowerCase() === n);
}

export function getHeader(headers: [string, string][], name: string): string | undefined {
  const n = name.toLowerCase();
  return headers.find(([k]) => k.toLowerCase() === n)?.[1];
}

const enc = encodeURIComponent;

// Appends query parameters to a URL, before any #fragment. Keys and values are percent-encoded.
export function buildUrl(url: string, query: KV[]): string {
  const extra = query.filter((q) => q.enabled && q.key.trim() !== "");
  if (extra.length === 0) return url.trim();
  const hashAt = url.indexOf("#");
  const base = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const qs = extra.map((q) => `${enc(q.key)}=${enc(q.value)}`).join("&");
  const sep = base.includes("?") ? (/[?&]$/.test(base) ? "" : "&") : "?";
  return `${base.trim()}${sep}${qs}${hash}`;
}

// Splits `https://x/y?a=1&b=2` into the base URL and a parameter table. Works on text, so {{vars}} survive.
export function splitUrlQuery(url: string): { url: string; query: KV[] } {
  const hashAt = url.indexOf("#");
  const hash = hashAt >= 0 ? url.slice(hashAt) : "";
  const head = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const q = head.indexOf("?");
  if (q < 0) return { url, query: [] };
  const query: KV[] = [];
  for (const part of head.slice(q + 1).split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    const k = eq < 0 ? part : part.slice(0, eq);
    const v = eq < 0 ? "" : part.slice(eq + 1);
    query.push({ key: safeDecode(k), value: safeDecode(v), enabled: true });
  }
  return { url: head.slice(0, q) + hash, query };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

export function prepareRequest(spec: RequestSpec): PreparedRequest {
  const headers: [string, string][] = spec.headers
    .filter((h) => h.enabled && h.key.trim() !== "")
    .map((h) => [h.key.trim(), h.value]);
  const query = [...spec.query];

  const a = spec.auth;
  if (a.kind === "bearer" && a.token !== "" && !hasHeader(headers, "authorization")) {
    headers.push(["Authorization", `Bearer ${a.token}`]);
  } else if (a.kind === "basic" && !hasHeader(headers, "authorization")) {
    const token = Buffer.from(`${a.username}:${a.password}`, "utf8").toString("base64");
    headers.push(["Authorization", `Basic ${token}`]);
  } else if (a.kind === "apikey" && a.name.trim() !== "") {
    if (a.in === "header") {
      if (!hasHeader(headers, a.name)) headers.push([a.name.trim(), a.value]);
    } else {
      query.push({ key: a.name.trim(), value: a.value, enabled: true });
    }
  }

  let body: PreparedBody = { type: "none" };
  const b = spec.body;
  switch (b.kind) {
    case "raw":
      body = { type: "text", text: b.text };
      if (b.contentType && !hasHeader(headers, "content-type")) headers.push(["Content-Type", b.contentType]);
      break;
    case "json":
      body = { type: "text", text: b.text };
      if (!hasHeader(headers, "content-type")) headers.push(["Content-Type", "application/json"]);
      break;
    case "form":
      body = {
        type: "form",
        fields: b.fields.filter((f) => f.enabled && f.key !== "").map((f): [string, string] => [f.key, f.value])
      };
      if (!hasHeader(headers, "content-type")) headers.push(["Content-Type", "application/x-www-form-urlencoded"]);
      break;
    case "multipart":
      body = {
        type: "multipart",
        fields: b.fields
          .filter((f) => f.enabled && f.key !== "")
          .map((f) => ({ name: f.key, value: f.value, isFile: !!f.file }))
      };
      break;
    case "file":
      body = { type: "file", path: b.path };
      if (!hasHeader(headers, "content-type")) headers.push(["Content-Type", "application/octet-stream"]);
      break;
  }

  return {
    method: spec.method.trim().toUpperCase() || "GET",
    url: buildUrl(spec.url, query),
    headers,
    body,
    options: spec.options
  };
}

export function formEncode(fields: [string, string][]): string {
  return fields.map(([k, v]) => `${enc(k).replace(/%20/g, "+")}=${enc(v).replace(/%20/g, "+")}`).join("&");
}

export interface EncodedBody {
  data: Buffer | null;
  contentType?: string; // set when the encoder owns the header (multipart boundary)
}

export type FileReader = (p: string) => Buffer;
const defaultReader: FileReader = (p) => fs.readFileSync(p);

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

function readUpload(p: string, read: FileReader): Buffer {
  const data = read(p);
  if (data.length > MAX_UPLOAD_BYTES) throw new Error(`File is larger than 50 MB: ${p}`);
  return data;
}

export function encodeBody(body: PreparedBody, read: FileReader = defaultReader): EncodedBody {
  switch (body.type) {
    case "none":
      return { data: null };
    case "text":
      return { data: Buffer.from(body.text, "utf8") };
    case "form":
      return { data: Buffer.from(formEncode(body.fields), "utf8") };
    case "file":
      return { data: readUpload(body.path, read) };
    case "multipart": {
      const boundary = "----DevToolBoundary" + randomBytes(12).toString("hex");
      const parts: Buffer[] = [];
      for (const f of body.fields) {
        const name = f.name.replace(/[\r\n"]/g, "_");
        if (f.isFile) {
          const file = path.basename(f.value).replace(/[\r\n"]/g, "_");
          parts.push(
            Buffer.from(
              `--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${file}"\r\nContent-Type: application/octet-stream\r\n\r\n`
            ),
            readUpload(f.value, read),
            Buffer.from("\r\n")
          );
        } else {
          parts.push(
            Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${f.value}\r\n`)
          );
        }
      }
      parts.push(Buffer.from(`--${boundary}--\r\n`));
      return { data: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
    }
  }
}
