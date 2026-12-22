// Sends a prepared request with Node's http/https modules (not fetch) so the timing phases are available.
// Enforces: timeout, cancel, redirect handling, a response size cap, TLS verification (unless opted out),
// and the metadata-address block, which is also checked on the DNS result to stop rebinding tricks.

import * as dns from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import * as zlib from "node:zlib";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { encodeBody, FileReader, getHeader, hasHeader } from "./prepare";
import { isSensitiveHeader } from "./redact";
import { checkTarget, isBlockedAddress } from "./safety";
import { maxResponseBytes, PreparedRequest } from "./types";

export type SendErrorCode = "timeout" | "aborted" | "blocked" | "network" | "tls" | "invalid" | "redirects";

export class SendError extends Error {
  constructor(
    message: string,
    public readonly code: SendErrorCode
  ) {
    super(message);
    this.name = "SendError";
  }
}

export interface SendSettings {
  maxBodyBytes?: number;
  allowMetadata?: boolean;
  maxRedirects?: number;
  signal?: AbortSignal;
  readFile?: FileReader;
  userAgent?: string;
}

export interface Timings {
  dns?: number; // ms; absent when the host was an IP address
  connect?: number;
  tls?: number; // absent for http
  ttfb: number; // request sent until the first byte of the response
  download: number;
  total: number; // whole call, including redirects
}

export interface RedirectHop {
  status: number;
  url: string;
  location: string;
}

export interface HttpResult {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: [string, string][];
  body: Buffer;
  truncated: boolean;
  declaredLength?: number; // Content-Length from the server, when present
  timings: Timings;
  finalUrl: string;
  redirects: RedirectHop[];
}

interface Hop {
  status: number;
  statusText: string;
  httpVersion: string;
  headers: [string, string][];
  body: Buffer;
  truncated: boolean;
  declaredLength?: number;
  timings: Omit<Timings, "total">;
}

const REDIRECT_CODES = new Set([301, 302, 303, 307, 308]);

function makeLookup(allowMetadata: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dns.lookup(hostname, options, (err, address, family) => {
      if (err) return callback(err, address as never, family as never);
      const list = Array.isArray(address) ? address.map((a) => a.address) : [String(address)];
      if (!allowMetadata && list.some(isBlockedAddress)) {
        const e = Object.assign(new Error(`${hostname} resolves to a blocked link-local or metadata address`), {
          code: "EDEVTOOLBLOCKED"
        });
        return callback(e, address as never, family as never);
      }
      callback(null, address as never, family as never);
    });
  };
}

function decoderFor(encoding: string | undefined): zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | undefined {
  switch ((encoding ?? "").trim().toLowerCase()) {
    case "gzip":
    case "x-gzip":
      return zlib.createGunzip();
    case "deflate":
      return zlib.createInflate();
    case "br":
      return zlib.createBrotliDecompress();
    default:
      return undefined;
  }
}

function sendOnce(
  req: PreparedRequest,
  url: URL,
  data: Buffer | null,
  headers: [string, string][],
  s: Required<Pick<SendSettings, "maxBodyBytes" | "allowMetadata">>,
  signal: AbortSignal | undefined,
  deadline: number
): Promise<Hop> {
  return new Promise<Hop>((resolve, reject) => {
    const started = performance.now();
    let tLookup: number | undefined;
    let tConnect: number | undefined;
    let tSecure: number | undefined;
    let tResponse = 0;
    let settled = false;

    const lib = url.protocol === "https:" ? https : http;
    const headerObj: http.OutgoingHttpHeaders = {};
    for (const [k, v] of headers) headerObj[k] = headerObj[k] === undefined ? v : `${String(headerObj[k])}, ${v}`;

    const remaining = Math.max(1, deadline - Date.now());
    const request = lib.request(
      {
        protocol: url.protocol,
        hostname: url.hostname.replace(/^\[|\]$/g, ""),
        port: url.port || undefined,
        path: url.pathname + url.search,
        method: req.method,
        headers: headerObj,
        agent: false,
        lookup: makeLookup(s.allowMetadata),
        rejectUnauthorized: !req.options.insecureTls
      },
      (res) => {
        tResponse = performance.now();
        const chunks: Buffer[] = [];
        let size = 0;
        let truncated = false;
        const declared = Number(res.headers["content-length"]);
        const decoder = decoderFor(res.headers["content-encoding"] as string | undefined);
        const source: Readable = decoder ? res.pipe(decoder) : res;
        const finish = (): void => {
          if (settled) return;
          settled = true;
          cleanup();
          const end = performance.now();
          const hdrs: [string, string][] = [];
          for (let i = 0; i < res.rawHeaders.length; i += 2) hdrs.push([res.rawHeaders[i], res.rawHeaders[i + 1]]);
          const base = tSecure ?? tConnect ?? tLookup ?? started;
          resolve({
            status: res.statusCode ?? 0,
            statusText: res.statusMessage ?? "",
            httpVersion: res.httpVersion,
            headers: hdrs,
            body: Buffer.concat(chunks),
            truncated,
            declaredLength: Number.isFinite(declared) ? declared : undefined,
            timings: {
              dns: tLookup !== undefined ? tLookup - started : undefined,
              connect: tConnect !== undefined ? tConnect - (tLookup ?? started) : undefined,
              tls: tSecure !== undefined && tConnect !== undefined ? tSecure - tConnect : undefined,
              ttfb: tResponse - base,
              download: end - tResponse
            }
          });
        };
        source.on("data", (chunk: Buffer) => {
          if (truncated) return;
          const room = s.maxBodyBytes - size;
          if (chunk.length > room) {
            if (room > 0) chunks.push(chunk.subarray(0, room));
            size += Math.max(room, 0);
            truncated = true;
            res.destroy();
            decoder?.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        source.on("end", finish);
        source.on("error", (e: Error) => fail(new SendError(`Could not read the response: ${e.message}`, "network")));
        res.on("error", (e: Error) => {
          if (!truncated) fail(new SendError(`Connection error: ${e.message}`, "network"));
        });
      }
    );

    const timer = setTimeout(() => {
      fail(
        new SendError(
          `Timed out after ${Math.round(remaining / 100) / 10} s. Change it under Options (new requests: devtool.http.timeoutSeconds).`,
          "timeout"
        )
      );
    }, remaining);
    const onAbort = (): void => fail(new SendError("Cancelled", "aborted"));
    signal?.addEventListener("abort", onAbort, { once: true });

    function cleanup(): void {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
    function fail(e: SendError): void {
      if (settled) return;
      settled = true;
      cleanup();
      request.destroy();
      reject(e);
    }

    request.on("socket", (socket) => {
      socket.on("lookup", () => (tLookup = performance.now()));
      socket.on("connect", () => (tConnect = performance.now()));
      socket.on("secureConnect", () => (tSecure = performance.now()));
    });
    request.on("error", (e: NodeJS.ErrnoException) => {
      if (e.code === "EDEVTOOLBLOCKED") return fail(new SendError(e.message, "blocked"));
      if (/CERT|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO|ERR_TLS|HOSTNAME_MISMATCH|EPROTO/i.test(e.code ?? e.message)) {
        return fail(
          new SendError(
            `TLS error (${e.code ?? e.message}). The certificate could not be verified. Turn off verification for this request only if you trust the server.`,
            "tls"
          )
        );
      }
      if (e.code === "ENOTFOUND") return fail(new SendError(`Host not found: ${url.hostname}`, "network"));
      if (e.code === "ECONNREFUSED") return fail(new SendError(`Connection refused by ${url.host}`, "network"));
      fail(new SendError(e.message || String(e.code), "network"));
    });

    if (data && data.length) request.write(data);
    request.end();
  });
}

export async function sendRequest(req: PreparedRequest, settings: SendSettings = {}): Promise<HttpResult> {
  const maxBodyBytes = settings.maxBodyBytes ?? maxResponseBytes();
  const allowMetadata = settings.allowMetadata ?? false;
  const maxRedirects = settings.maxRedirects ?? 10;
  const t0 = performance.now();
  const deadline = Date.now() + req.options.timeoutMs;

  let method = req.method;
  let url = req.url;
  let encoded: ReturnType<typeof encodeBody>;
  try {
    encoded = encodeBody(req.body, settings.readFile);
  } catch (e) {
    throw new SendError(`Could not read the body: ${e instanceof Error ? e.message : String(e)}`, "invalid");
  }
  let data = encoded.data;
  let headers = req.headers.map(([k, v]): [string, string] => [k, v]);
  if (encoded.contentType)
    headers = headers
      .filter(([k]) => k.toLowerCase() !== "content-type")
      .concat([["Content-Type", encoded.contentType]]);
  if (!hasHeader(headers, "accept-encoding")) headers.push(["Accept-Encoding", "gzip, deflate, br"]);
  if (!hasHeader(headers, "user-agent")) headers.push(["User-Agent", settings.userAgent ?? "dev-tool-api-client"]);
  if (!hasHeader(headers, "accept")) headers.push(["Accept", "*/*"]);

  const redirects: RedirectHop[] = [];
  for (let hop = 0; ; hop++) {
    const check = checkTarget(url, allowMetadata);
    if (!check.ok)
      throw new SendError(check.reason ?? "Blocked", check.reason?.startsWith("Blocked") ? "blocked" : "invalid");
    const parsed = new URL(url);

    const outHeaders = headers.filter(([k]) => k.toLowerCase() !== "content-length" || data === null);
    if (data && !hasHeader(outHeaders, "content-length")) outHeaders.push(["Content-Length", String(data.length)]);
    if (!hasHeader(outHeaders, "host")) outHeaders.push(["Host", parsed.host]);

    if (settings.signal?.aborted) throw new SendError("Cancelled", "aborted");
    const res = await sendOnce(
      { ...req, method },
      parsed,
      data,
      outHeaders,
      { maxBodyBytes, allowMetadata },
      settings.signal,
      deadline
    );

    const location = getHeader(res.headers, "location");
    if (req.options.followRedirects && REDIRECT_CODES.has(res.status) && location) {
      if (hop >= maxRedirects) throw new SendError(`Stopped after ${maxRedirects} redirects`, "redirects");
      let next: URL;
      try {
        next = new URL(location, parsed);
      } catch {
        throw new SendError(`Redirect to an invalid location: ${location}`, "invalid");
      }
      redirects.push({ status: res.status, url, location: next.toString() });
      // Credentials must not follow a redirect to another origin.
      if (next.origin !== parsed.origin) {
        headers = headers.filter(([k]) => !isSensitiveHeader(k));
      }
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
        if (method !== "HEAD") method = "GET";
        data = null;
        headers = headers.filter(([k]) => !/^content-(type|length)$/i.test(k));
      }
      url = next.toString();
      continue;
    }

    return {
      status: res.status,
      statusText: res.statusText,
      httpVersion: res.httpVersion,
      headers: res.headers,
      body: res.body,
      truncated: res.truncated,
      declaredLength: res.declaredLength,
      timings: { ...res.timings, total: performance.now() - t0 },
      finalUrl: url,
      redirects
    };
  }
}
