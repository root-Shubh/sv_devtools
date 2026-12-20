// {{variable}} resolution. Values may contain other variables (nested). `\{{` writes a literal `{{`.
// Built-ins: {{$uuid}}, {{$timestamp}} (seconds), {{$isoTimestamp}}.

import { randomUUID } from "node:crypto";
import { AuthSpec, BodySpec, KV, MultipartField, RequestSpec } from "./types";

export class VariableError extends Error {
  constructor(
    message: string,
    public readonly missing: string[],
    public readonly cyclic: string[] = []
  ) {
    super(message);
    this.name = "VariableError";
  }
}

export interface ResolveResult {
  text: string;
  used: string[];
  missing: string[];
  cyclic: string[];
}

const TOKEN = /(\\)?\{\{\s*([A-Za-z0-9_.$-]+)\s*\}\}/g;
const MAX_DEPTH = 10;

export interface Dynamic {
  uuid(): string;
  now(): Date;
}
const realDynamic: Dynamic = { uuid: () => randomUUID(), now: () => new Date() };

function builtin(name: string, dyn: Dynamic): string | undefined {
  if (name === "$uuid" || name === "$guid") return dyn.uuid();
  if (name === "$timestamp") return String(Math.floor(dyn.now().getTime() / 1000));
  if (name === "$isoTimestamp") return dyn.now().toISOString();
  return undefined;
}

export function resolveText(text: string, vars: Record<string, string>, dyn: Dynamic = realDynamic): ResolveResult {
  const used = new Set<string>();
  const missing = new Set<string>();
  const cyclic = new Set<string>();

  const expand = (input: string, stack: string[]): string =>
    input.replace(TOKEN, (whole: string, escape: string | undefined, name: string) => {
      if (escape) return whole.slice(1); // `\{{x}}` stays as literal `{{x}}`
      const dynamicValue = builtin(name, dyn);
      if (dynamicValue !== undefined) return dynamicValue;
      if (stack.includes(name)) {
        cyclic.add(name);
        return whole;
      }
      if (!Object.prototype.hasOwnProperty.call(vars, name)) {
        missing.add(name);
        return whole;
      }
      used.add(name);
      if (stack.length >= MAX_DEPTH) {
        cyclic.add(name);
        return whole;
      }
      return expand(vars[name], [...stack, name]);
    });

  const out = expand(text, []);
  return { text: out, used: [...used], missing: [...missing], cyclic: [...cyclic] };
}

// Names referenced by a piece of text, in order, without duplicates. Escaped and built-in names are skipped.
export function findVariables(text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(TOKEN)) {
    if (m[1] || m[2].startsWith("$")) continue;
    if (!names.includes(m[2])) names.push(m[2]);
  }
  return names;
}

export interface ResolvedRequest {
  request: RequestSpec;
  used: string[];
}

// Resolves every text field of a request. Throws VariableError listing all missing or cyclic names at once.
export function resolveRequest(
  spec: RequestSpec,
  vars: Record<string, string>,
  dyn: Dynamic = realDynamic
): ResolvedRequest {
  const used = new Set<string>();
  const missing = new Set<string>();
  const cyclic = new Set<string>();
  const r = (s: string): string => {
    const res = resolveText(s, vars, dyn);
    res.used.forEach((u) => used.add(u));
    res.missing.forEach((u) => missing.add(u));
    res.cyclic.forEach((u) => cyclic.add(u));
    return res.text;
  };
  const kv = (list: KV[]): KV[] => list.map((x) => (x.enabled ? { ...x, key: r(x.key), value: r(x.value) } : x));

  let body: BodySpec = spec.body;
  switch (body.kind) {
    case "raw":
      body = { ...body, text: r(body.text), contentType: body.contentType ? r(body.contentType) : undefined };
      break;
    case "json":
      body = { ...body, text: r(body.text) };
      break;
    case "form":
      body = { ...body, fields: kv(body.fields) };
      break;
    case "multipart":
      body = {
        ...body,
        fields: body.fields.map((f): MultipartField => (f.enabled ? { ...f, key: r(f.key), value: r(f.value) } : f))
      };
      break;
    case "file":
      body = { ...body, path: r(body.path) };
      break;
  }

  let auth: AuthSpec = spec.auth;
  switch (auth.kind) {
    case "bearer":
      auth = { ...auth, token: r(auth.token) };
      break;
    case "basic":
      auth = { ...auth, username: r(auth.username), password: r(auth.password) };
      break;
    case "apikey":
      auth = { ...auth, name: r(auth.name), value: r(auth.value) };
      break;
  }

  const request: RequestSpec = {
    ...spec,
    method: r(spec.method),
    url: r(spec.url),
    query: kv(spec.query),
    headers: kv(spec.headers),
    body,
    auth
  };

  if (missing.size || cyclic.size) {
    const parts: string[] = [];
    if (missing.size) parts.push(`Undefined variable${missing.size > 1 ? "s" : ""}: ${[...missing].join(", ")}`);
    if (cyclic.size) parts.push(`Circular variable reference: ${[...cyclic].join(", ")}`);
    throw new VariableError(parts.join(". "), [...missing], [...cyclic]);
  }
  return { request, used: [...used] };
}

// Every variable name a request mentions, so the UI can show what it needs.
export function requestVariables(spec: RequestSpec): string[] {
  const probe = new Set<string>();
  const add = (s: string): void => findVariables(s).forEach((n) => probe.add(n));
  add(spec.method);
  add(spec.url);
  const on = <T extends { enabled: boolean; key: string; value: string }>(l: T[]): void =>
    l.forEach((x) => {
      if (x.enabled) [x.key, x.value].forEach(add);
    });
  on(spec.query);
  on(spec.headers);
  const b = spec.body;
  if (b.kind === "raw" || b.kind === "json") add(b.text);
  if (b.kind === "form") on(b.fields);
  if (b.kind === "multipart") on(b.fields);
  if (b.kind === "file") add(b.path);
  const a = spec.auth;
  if (a.kind === "bearer") add(a.token);
  if (a.kind === "basic") [a.username, a.password].forEach(add);
  if (a.kind === "apikey") [a.name, a.value].forEach(add);
  return [...probe];
}
