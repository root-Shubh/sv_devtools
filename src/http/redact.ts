// What must never reach history, saved collections or logs: credentials in headers, URLs, auth and bodies.
// Builds on the shared secret masker in src/ai/redact.ts.

import { redact } from "../ai/redact";
import { HistoryEntry, KV, RequestSpec } from "./types";

export const MASK = "[REDACTED]";

// The shared masker would swallow {{variable}} references (they look like secret values), so skip them.
function redactKeepingVariables(text: string): string {
  return text
    .split(/(\{\{\s*[A-Za-z0-9_.$-]+\s*\}\})/)
    .map((part, idx) => (idx % 2 === 1 ? part : redact(part)))
    .join("");
}

const SENSITIVE_EXACT = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key"]);
const SENSITIVE_PATTERN = /token|secret|key|password/i;
const SENSITIVE_PARAM = /token|secret|key|password|passwd|pwd|sig|signature|auth|credential|session/i;

export function isSensitiveHeader(name: string): boolean {
  const n = name.trim().toLowerCase();
  return SENSITIVE_EXACT.has(n) || SENSITIVE_PATTERN.test(n);
}

export function redactHeaders(headers: [string, string][]): [string, string][] {
  return headers.map(([k, v]) => [k, isSensitiveHeader(k) ? MASK : v]);
}

// A value that is only a {{variable}} reference (optionally after Bearer/Basic) holds no secret itself.
const VARIABLE_ONLY = /^\s*(?:(?:bearer|basic|token)\s+)?(?:\{\{\s*[A-Za-z0-9_.$-]+\s*\}\}\s*)+$/i;
export const isVariableReference = (v: string): boolean => VARIABLE_ONLY.test(v);

// Masks credentials inside a URL: user:password@host and sensitive query parameters. {{variables}} are kept.
export function redactUrl(url: string): string {
  let out = url.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)([^/?#@\s]*):([^/?#@\s]*)@/i,
    (_m, scheme: string, user: string) => `${scheme}${user}:${MASK}@`
  );
  out = out.replace(/([?&])([^=&#]+)=([^&#]*)/g, (m, sep: string, key: string, value: string) => {
    let decoded = key;
    try {
      decoded = decodeURIComponent(key);
    } catch {
      /* keep raw key */
    }
    return SENSITIVE_PARAM.test(decoded) && value !== "" && !isVariableReference(value) ? `${sep}${key}=${MASK}` : m;
  });
  return redactKeepingVariables(out);
}

export interface SanitizeResult {
  request: RequestSpec;
  removed: number; // credentials that were literal values and had to be dropped
}

// Returns a copy of the request that is safe to store: literal credentials are replaced by `replacement`.
// Anything that is a {{variable}} reference stays, because it holds no secret.
export function sanitizeRequest(spec: RequestSpec, replacement = ""): SanitizeResult {
  let removed = 0;
  const scrub = (v: string): string => {
    if (v === "" || isVariableReference(v)) return v;
    removed++;
    return replacement;
  };
  const headers: KV[] = spec.headers.map((h) => (isSensitiveHeader(h.key) ? { ...h, value: scrub(h.value) } : h));
  const query: KV[] = spec.query.map((q) => (SENSITIVE_PARAM.test(q.key) ? { ...q, value: scrub(q.value) } : q));
  let auth = spec.auth;
  if (auth.kind === "bearer") auth = { ...auth, token: scrub(auth.token) };
  else if (auth.kind === "basic") auth = { ...auth, password: scrub(auth.password) };
  else if (auth.kind === "apikey") auth = { ...auth, value: scrub(auth.value) };
  const url = redactUrl(spec.url);
  if (url !== spec.url) removed++;
  return { request: { ...spec, url, headers, query, auth }, removed };
}

// History keeps the request shape (so it can be reopened) but never credentials, and never response bodies.
export function sanitizeForHistory(spec: RequestSpec): RequestSpec {
  const { request } = sanitizeRequest(spec, MASK);
  const body = request.body;
  if (body.kind === "raw" || body.kind === "json") {
    request.body = { ...body, text: redactKeepingVariables(body.text) };
  } else if (body.kind === "form") {
    request.body = {
      ...body,
      fields: body.fields.map((f) =>
        SENSITIVE_PARAM.test(f.key) && !isVariableReference(f.value) && f.value !== "" ? { ...f, value: MASK } : f
      )
    };
  } else if (body.kind === "multipart") {
    request.body = {
      ...body,
      fields: body.fields.map((f) =>
        !f.file && SENSITIVE_PARAM.test(f.key) && !isVariableReference(f.value) && f.value !== ""
          ? { ...f, value: MASK }
          : f
      )
    };
  }
  return request;
}

export function toHistoryEntry(
  id: string,
  at: number,
  spec: RequestSpec,
  outcome: { status?: number; statusText?: string; ms?: number; bytes?: number; error?: string },
  env?: string
): HistoryEntry {
  const request = sanitizeForHistory(spec);
  return {
    id,
    at,
    method: spec.method,
    url: request.url,
    status: outcome.status,
    statusText: outcome.statusText,
    ms: outcome.ms,
    bytes: outcome.bytes,
    error: outcome.error ? redact(outcome.error) : undefined,
    env,
    request
  };
}

export const HISTORY_LIMIT = 50;

export function pushHistory(list: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  return [entry, ...list].slice(0, HISTORY_LIMIT);
}
