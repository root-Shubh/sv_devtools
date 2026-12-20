// Collections (folders and saved requests), environments, import/export validation and the stored file format.
// The stored JSON is readable and never contains secrets: secret variable values live in VS Code secret storage,
// and literal credentials in requests are blanked before writing.

import { randomUUID } from "node:crypto";
import { sanitizeRequest } from "./redact";
import {
  AuthSpec,
  BodySpec,
  CollectionItem,
  DEFAULT_TIMEOUT_MS,
  emptyRequest,
  Environment,
  KV,
  MultipartField,
  RequestSpec
} from "./types";

export const COLLECTION_FORMAT = "devtool-http-collection";
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 5000;
const MAX_DEPTH = 8;
const MAX_TEXT = 1_000_000; // one body
const MAX_FIELD = 8192; // names, urls, header values

export interface StoreData {
  version: 1;
  items: CollectionItem[];
  environments: Environment[];
  activeEnv?: string;
}

export const emptyStore = (): StoreData => ({ version: 1, items: [], environments: [] });

export type Validation<T> = { ok: true; value: T; warnings: string[] } | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown, max = MAX_FIELD, fallback = ""): string =>
  typeof v === "string" ? v.slice(0, max) : fallback;

function kvList(v: unknown, max = 200): KV[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, max)
    .filter(isObj)
    .map((x) => ({ key: str(x.key), value: str(x.value, MAX_TEXT), enabled: x.enabled !== false }));
}

const METHOD_TOKEN = /^[A-Za-z]{1,16}$/;

export function sanitizeSpec(v: unknown, errors: string[], where: string): RequestSpec | undefined {
  if (!isObj(v)) {
    errors.push(`${where}: request must be an object`);
    return undefined;
  }
  const base = emptyRequest();
  const method = str(v.method, 16, "GET").toUpperCase();
  if (!METHOD_TOKEN.test(method)) {
    errors.push(`${where}: invalid method "${method}"`);
    return undefined;
  }
  if (typeof v.url !== "string") {
    errors.push(`${where}: url must be a string`);
    return undefined;
  }
  let body: BodySpec = { kind: "none" };
  if (isObj(v.body)) {
    const b = v.body;
    switch (b.kind) {
      case "raw":
        body = {
          kind: "raw",
          text: str(b.text, MAX_TEXT),
          contentType: b.contentType ? str(b.contentType, 200) : undefined
        };
        break;
      case "json":
        body = { kind: "json", text: str(b.text, MAX_TEXT) };
        break;
      case "form":
        body = { kind: "form", fields: kvList(b.fields) };
        break;
      case "multipart":
        body = {
          kind: "multipart",
          fields: (Array.isArray(b.fields) ? b.fields.slice(0, 200) : []).filter(isObj).map((f): MultipartField => ({
            key: str(f.key),
            value: str(f.value, MAX_TEXT),
            enabled: f.enabled !== false,
            file: f.file === true
          }))
        };
        break;
      case "file":
        body = { kind: "file", path: str(b.path) };
        break;
    }
  }
  let auth: AuthSpec = { kind: "none" };
  if (isObj(v.auth)) {
    const a = v.auth;
    if (a.kind === "bearer") auth = { kind: "bearer", token: str(a.token) };
    else if (a.kind === "basic") auth = { kind: "basic", username: str(a.username), password: str(a.password) };
    else if (a.kind === "apikey")
      auth = { kind: "apikey", name: str(a.name), value: str(a.value), in: a.in === "query" ? "query" : "header" };
  }
  const o = isObj(v.options) ? v.options : {};
  const timeout =
    typeof o.timeoutMs === "number" && o.timeoutMs >= 100 && o.timeoutMs <= 600000
      ? Math.round(o.timeoutMs)
      : DEFAULT_TIMEOUT_MS;
  return {
    ...base,
    name: v.name ? str(v.name, 200) : undefined,
    method,
    url: str(v.url),
    query: kvList(v.query),
    headers: kvList(v.headers),
    body,
    auth,
    options: {
      timeoutMs: timeout,
      followRedirects: o.followRedirects !== false,
      insecureTls: o.insecureTls === true
    }
  };
}

interface Counter {
  n: number;
}

function sanitizeItems(v: unknown, errors: string[], depth: number, counter: Counter, where: string): CollectionItem[] {
  if (!Array.isArray(v)) {
    errors.push(`${where}: items must be an array`);
    return [];
  }
  if (depth > MAX_DEPTH) {
    errors.push(`${where}: folders are nested more than ${MAX_DEPTH} levels deep`);
    return [];
  }
  const out: CollectionItem[] = [];
  v.forEach((raw, i) => {
    const here = `${where}[${i}]`;
    if (counter.n >= MAX_ITEMS) {
      if (counter.n === MAX_ITEMS) errors.push(`More than ${MAX_ITEMS} items`);
      counter.n++;
      return;
    }
    counter.n++;
    if (!isObj(raw)) {
      errors.push(`${here}: item must be an object`);
      return;
    }
    const name = str(raw.name, 200, "Untitled") || "Untitled";
    if (raw.type === "folder") {
      out.push({
        type: "folder",
        id: randomUUID(),
        name,
        items: sanitizeItems(raw.items ?? [], errors, depth + 1, counter, `${here}.items`)
      });
    } else if (raw.type === "request") {
      const spec = sanitizeSpec(raw.request, errors, here);
      if (spec) out.push({ type: "request", id: randomUUID(), name, request: spec });
    } else {
      errors.push(`${here}: type must be "request" or "folder"`);
    }
  });
  return out;
}

function sanitizeEnvironments(v: unknown): Environment[] {
  if (!Array.isArray(v)) return [];
  return v
    .slice(0, 50)
    .filter(isObj)
    .map((e) => ({
      name: str(e.name, 100, "env") || "env",
      variables: (Array.isArray(e.variables) ? e.variables.slice(0, 500) : []).filter(isObj).map((x) => {
        const secret = x.secret === true;
        // A secret's value is never read from a file.
        return { key: str(x.key, 200), value: secret ? "" : str(x.value, MAX_FIELD), secret };
      })
    }));
}

export interface ImportedCollection {
  name: string;
  items: CollectionItem[];
  environments: Environment[];
}

export function validateCollection(text: string): Validation<ImportedCollection> {
  if (Buffer.byteLength(text, "utf8") > MAX_IMPORT_BYTES) {
    return { ok: false, errors: [`File is larger than ${MAX_IMPORT_BYTES / 1024 / 1024} MB`] };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`] };
  }
  if (!isObj(data)) return { ok: false, errors: ["Top level must be an object"] };
  if (data.format !== COLLECTION_FORMAT) {
    return { ok: false, errors: [`Missing or wrong "format" (expected "${COLLECTION_FORMAT}")`] };
  }
  if (data.version !== 1) return { ok: false, errors: [`Unsupported version ${String(data.version)}`] };
  const errors: string[] = [];
  const items = sanitizeItems(data.items, errors, 0, { n: 0 }, "items");
  if (errors.length && items.length === 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: str(data.name, 200, "Imported") || "Imported",
      items,
      environments: sanitizeEnvironments(data.environments)
    },
    warnings: errors
  };
}

// ---- Stored format ----

function scrubItems(items: CollectionItem[], counter: { removed: number }): CollectionItem[] {
  return items.map((it) => {
    if (it.type === "folder") return { ...it, items: scrubItems(it.items, counter) };
    const { request, removed } = sanitizeRequest(it.request, "");
    counter.removed += removed;
    return { ...it, request };
  });
}

export function scrubStore(data: StoreData): { data: StoreData; removed: number } {
  const counter = { removed: 0 };
  const items = scrubItems(data.items, counter);
  const environments = data.environments.map((e) => ({
    ...e,
    variables: e.variables.map((v) => (v.secret ? { ...v, value: "" } : v))
  }));
  return { data: { ...data, items, environments }, removed: counter.removed };
}

export function serializeStore(data: StoreData): { text: string; removed: number } {
  const { data: clean, removed } = scrubStore(data);
  return { text: JSON.stringify({ format: "devtool-http-store", ...clean }, null, 2) + "\n", removed };
}

export function parseStore(text: string | undefined): StoreData {
  if (!text) return emptyStore();
  try {
    const d: unknown = JSON.parse(text);
    if (!isObj(d)) return emptyStore();
    const errors: string[] = [];
    return {
      version: 1,
      items: sanitizeItems(d.items ?? [], errors, 0, { n: 0 }, "items"),
      environments: sanitizeEnvironments(d.environments),
      activeEnv: typeof d.activeEnv === "string" ? d.activeEnv : undefined
    };
  } catch {
    return emptyStore();
  }
}

export function exportCollection(name: string, data: StoreData, includeEnvironments: boolean): string {
  const { data: clean } = scrubStore(data);
  return (
    JSON.stringify(
      {
        format: COLLECTION_FORMAT,
        version: 1,
        name,
        items: clean.items,
        ...(includeEnvironments ? { environments: clean.environments } : {})
      },
      null,
      2
    ) + "\n"
  );
}

// ---- Tree helpers ----

export function addRequest(
  items: CollectionItem[],
  name: string,
  request: RequestSpec,
  folderId?: string
): CollectionItem[] {
  const entry: CollectionItem = { type: "request", id: randomUUID(), name, request };
  if (!folderId) return [...items, entry];
  return items.map((it) =>
    it.type === "folder"
      ? it.id === folderId
        ? { ...it, items: [...it.items, entry] }
        : { ...it, items: addRequest(it.items, name, request, folderId) }
      : it
  );
}

export function addFolder(items: CollectionItem[], name: string): CollectionItem[] {
  return [...items, { type: "folder", id: randomUUID(), name, items: [] }];
}

export function removeItem(items: CollectionItem[], id: string): CollectionItem[] {
  return items
    .filter((it) => it.id !== id)
    .map((it) => (it.type === "folder" ? { ...it, items: removeItem(it.items, id) } : it));
}

export function findItem(items: CollectionItem[], id: string): CollectionItem | undefined {
  for (const it of items) {
    if (it.id === id) return it;
    if (it.type === "folder") {
      const f = findItem(it.items, id);
      if (f) return f;
    }
  }
  return undefined;
}

export function countRequests(items: CollectionItem[]): number {
  return items.reduce((n, it) => n + (it.type === "folder" ? countRequests(it.items) : 1), 0);
}

// ---- Environments and secrets ----

export const secretKey = (env: string, key: string): string => `devtool.http.secret.${env}.${key}`;

export interface BuiltVariables {
  vars: Record<string, string>;
  secretNames: Set<string>;
}

export async function buildVariables(
  env: Environment | undefined,
  getSecret: (storageKey: string) => Promise<string | undefined>,
  fileVars: Record<string, string> = {}
): Promise<BuiltVariables> {
  const vars: Record<string, string> = {};
  const secretNames = new Set<string>();
  for (const v of env?.variables ?? []) {
    if (!v.key) continue;
    if (v.secret) {
      secretNames.add(v.key);
      const value = await getSecret(secretKey(env!.name, v.key));
      if (value !== undefined) vars[v.key] = value;
    } else vars[v.key] = v.value;
  }
  // File variables from a .http file override the environment, but never hide a secret.
  for (const [k, v] of Object.entries(fileVars)) if (!secretNames.has(k)) vars[k] = v;
  return { vars, secretNames };
}

// Masks secret values in text shown to the user (resolved URL preview).
export function maskSecrets(text: string, vars: Record<string, string>, secretNames: Set<string>): string {
  let out = text;
  for (const name of secretNames) {
    const value = vars[name];
    if (value) out = out.split(value).join("••••");
  }
  return out;
}
