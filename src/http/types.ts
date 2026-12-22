// Data model for the API Client. Plain data only, no VS Code imports, so everything here is testable.

import { limit } from "../limits";

export interface KV {
  key: string;
  value: string;
  enabled: boolean;
}

export interface MultipartField {
  key: string;
  value: string; // text, or a file path when file is true
  enabled: boolean;
  file?: boolean;
}

export type BodySpec =
  | { kind: "none" }
  | { kind: "raw"; text: string; contentType?: string }
  | { kind: "json"; text: string }
  | { kind: "form"; fields: KV[] }
  | { kind: "multipart"; fields: MultipartField[] }
  | { kind: "file"; path: string };

export type AuthSpec =
  | { kind: "none" }
  | { kind: "bearer"; token: string }
  | { kind: "basic"; username: string; password: string }
  | { kind: "apikey"; name: string; value: string; in: "header" | "query" };

export interface RequestOptions {
  timeoutMs: number;
  followRedirects: boolean;
  insecureTls: boolean; // explicit per-request opt-out of certificate checks
}

export interface RequestSpec {
  name?: string;
  method: string;
  url: string; // may contain {{variables}}; may carry its own query string
  query: KV[]; // extra query parameters, appended to the URL
  headers: KV[];
  body: BodySpec;
  auth: AuthSpec;
  options: RequestOptions;
}

export const defaultTimeoutMs = () => limit("http.timeoutSeconds") * 1000;
export const maxResponseBytes = () => limit("http.maxResponseMB") * 1024 * 1024;
export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

export function emptyRequest(): RequestSpec {
  return {
    method: "GET",
    url: "",
    query: [],
    headers: [],
    body: { kind: "none" },
    auth: { kind: "none" },
    options: { timeoutMs: defaultTimeoutMs(), followRedirects: true, insecureTls: false }
  };
}

export type PreparedBody =
  | { type: "none" }
  | { type: "text"; text: string }
  | { type: "form"; fields: [string, string][] }
  | { type: "multipart"; fields: { name: string; value: string; isFile: boolean }[] }
  | { type: "file"; path: string };

// A request with every variable resolved and auth folded in: what is actually sent, and what the generators describe.
export interface PreparedRequest {
  method: string;
  url: string;
  headers: [string, string][];
  body: PreparedBody;
  options: RequestOptions;
}

export interface Environment {
  name: string;
  variables: { key: string; value: string; secret: boolean }[];
}

export type CollectionItem =
  | { type: "request"; id: string; name: string; request: RequestSpec }
  | { type: "folder"; id: string; name: string; items: CollectionItem[] };

export interface HistoryEntry {
  id: string;
  at: number; // epoch ms
  method: string;
  url: string; // template form, secrets masked
  status?: number;
  statusText?: string;
  ms?: number;
  bytes?: number;
  error?: string;
  env?: string;
  request: RequestSpec; // sanitised: no credentials
}
