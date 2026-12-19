// "Copy as ..." code generators. Input is a prepared request (variables resolved, auth folded into headers).
// Output is deterministic text, so the tests can compare it exactly.

import { getHeader } from "./prepare";
import { PreparedRequest } from "./types";

export type CodegenTarget = "curl" | "fetch" | "axios" | "python" | "powershell" | "csharp";

export const CODEGEN_TARGETS: { id: CodegenTarget; label: string }[] = [
  { id: "curl", label: "cURL" },
  { id: "fetch", label: "JavaScript fetch" },
  { id: "axios", label: "JavaScript axios" },
  { id: "python", label: "Python requests" },
  { id: "powershell", label: "PowerShell Invoke-RestMethod" },
  { id: "csharp", label: "C# HttpClient" }
];

export function generateCode(target: CodegenTarget, req: PreparedRequest): string {
  switch (target) {
    case "curl":
      return toCurl(req);
    case "fetch":
      return toFetch(req);
    case "axios":
      return toAxios(req);
    case "python":
      return toPython(req);
    case "powershell":
      return toPowerShell(req);
    case "csharp":
      return toCSharp(req);
  }
}

const hasBody = (r: PreparedRequest): boolean => r.body.type !== "none";

function parsedJson(r: PreparedRequest): unknown {
  if (r.body.type !== "text") return undefined;
  const ct = getHeader(r.headers, "content-type") ?? "";
  if (!/json/i.test(ct)) return undefined;
  try {
    return JSON.parse(r.body.text);
  } catch {
    return undefined;
  }
}

const isObject = (v: unknown): boolean => v !== null && typeof v === "object";

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((l, i) => (i === 0 ? l : pad + l))
    .join("\n");
}

// ---- cURL ----

const shq = (s: string): string => "'" + s.replace(/'/g, "'\\''") + "'";

export function toCurl(r: PreparedRequest): string {
  const first: string[] = ["curl"];
  if (r.method === "HEAD") first.push("-I");
  else if (r.method !== "GET" || hasBody(r)) first.push("-X", r.method);
  first.push(shq(r.url));
  const rest: string[] = [];
  if (r.options.insecureTls) rest.push("-k");
  if (r.options.followRedirects) rest.push("-L");
  for (const [k, v] of r.headers) rest.push(`-H ${shq(`${k}: ${v}`)}`);
  const b = r.body;
  if (b.type === "text") rest.push(`--data-raw ${shq(b.text)}`);
  else if (b.type === "form") for (const [k, v] of b.fields) rest.push(`--data-urlencode ${shq(`${k}=${v}`)}`);
  else if (b.type === "multipart")
    for (const f of b.fields) rest.push(`-F ${shq(`${f.name}=${f.isFile ? "@" : ""}${f.value}`)}`);
  else if (b.type === "file") rest.push(`--data-binary ${shq("@" + b.path)}`);
  return [first.join(" "), ...rest].join(" \\\n  ");
}

// ---- JavaScript ----

const js = (s: string): string => JSON.stringify(s);

function jsHeaders(r: PreparedRequest, pad: number): string {
  const p = " ".repeat(pad);
  return `{\n${r.headers.map(([k, v]) => `${p}  ${js(k)}: ${js(v)}`).join(",\n")}\n${p}}`;
}

export function toFetch(r: PreparedRequest): string {
  const imports: string[] = [];
  const pre: string[] = [];
  const opts: string[] = [];
  if (r.options.insecureTls)
    pre.push(
      "// TLS verification was disabled for this request. In Node, set NODE_TLS_REJECT_UNAUTHORIZED=0 for local testing only."
    );
  if (r.method !== "GET") opts.push(`  method: ${js(r.method)}`);
  if (r.headers.length) opts.push(`  headers: ${jsHeaders(r, 2)}`);
  const b = r.body;
  const json = parsedJson(r);
  if (b.type === "text") {
    opts.push(
      isObject(json) ? `  body: JSON.stringify(${indent(JSON.stringify(json, null, 2), 2)})` : `  body: ${js(b.text)}`
    );
  } else if (b.type === "form") {
    opts.push(`  body: new URLSearchParams([${b.fields.map(([k, v]) => `[${js(k)}, ${js(v)}]`).join(", ")}])`);
  } else if (b.type === "multipart") {
    pre.push("const form = new FormData();");
    for (const f of b.fields) {
      if (f.isFile) {
        if (!imports.includes('import { openAsBlob } from "node:fs";'))
          imports.push('import { openAsBlob } from "node:fs";');
        pre.push(
          `form.append(${js(f.name)}, await openAsBlob(${js(f.value)}), ${js(f.value.split(/[\\/]/).pop() ?? "file")});`
        );
      } else pre.push(`form.append(${js(f.name)}, ${js(f.value)});`);
    }
    pre.push("");
    opts.push("  body: form");
  } else if (b.type === "file") {
    imports.push('import { readFile } from "node:fs/promises";');
    opts.push(`  body: await readFile(${js(b.path)})`);
  }
  if (!r.options.followRedirects) opts.push('  redirect: "manual"');
  const call = opts.length ? `await fetch(${js(r.url)}, {\n${opts.join(",\n")}\n});` : `await fetch(${js(r.url)});`;
  const out = [
    ...imports,
    ...(imports.length ? [""] : []),
    ...pre,
    `const response = ${call}`,
    "console.log(response.status);",
    "console.log(await response.text());"
  ];
  return out.join("\n");
}

export function toAxios(r: PreparedRequest): string {
  const imports = ['import axios from "axios";'];
  const pre: string[] = [];
  const opts: string[] = [`  method: ${js(r.method.toLowerCase())}`, `  url: ${js(r.url)}`];
  if (r.headers.length) opts.push(`  headers: ${jsHeaders(r, 2)}`);
  const b = r.body;
  const json = parsedJson(r);
  if (b.type === "text") {
    opts.push(isObject(json) ? `  data: ${indent(JSON.stringify(json, null, 2), 2)}` : `  data: ${js(b.text)}`);
  } else if (b.type === "form") {
    opts.push(`  data: new URLSearchParams([${b.fields.map(([k, v]) => `[${js(k)}, ${js(v)}]`).join(", ")}])`);
  } else if (b.type === "multipart") {
    pre.push("const form = new FormData();");
    for (const f of b.fields) {
      if (f.isFile) {
        if (!imports.includes('import { openAsBlob } from "node:fs";'))
          imports.push('import { openAsBlob } from "node:fs";');
        pre.push(
          `form.append(${js(f.name)}, await openAsBlob(${js(f.value)}), ${js(f.value.split(/[\\/]/).pop() ?? "file")});`
        );
      } else pre.push(`form.append(${js(f.name)}, ${js(f.value)});`);
    }
    pre.push("");
    opts.push("  data: form");
  } else if (b.type === "file") {
    imports.push('import { readFile } from "node:fs/promises";');
    opts.push(`  data: await readFile(${js(b.path)})`);
  }
  if (!r.options.followRedirects) opts.push("  maxRedirects: 0");
  if (r.options.insecureTls) {
    imports.push('import https from "node:https";');
    opts.push("  httpsAgent: new https.Agent({ rejectUnauthorized: false })");
  }
  return [
    ...imports,
    "",
    ...pre,
    `const response = await axios.request({\n${opts.join(",\n")}\n});`,
    "console.log(response.status, response.data);"
  ].join("\n");
}

// ---- Python ----

const py = (s: string): string => JSON.stringify(s);

function pyLiteral(v: unknown, depth: number): string {
  const pad = "    ".repeat(depth + 1);
  const end = "    ".repeat(depth);
  if (v === null) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return py(v);
  if (Array.isArray(v)) {
    if (v.length === 0) return "[]";
    return `[\n${v.map((x) => pad + pyLiteral(x, depth + 1)).join(",\n")}\n${end}]`;
  }
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length === 0) return "{}";
  return `{\n${entries.map(([k, x]) => `${pad}${py(k)}: ${pyLiteral(x, depth + 1)}`).join(",\n")}\n${end}}`;
}

export function toPython(r: PreparedRequest): string {
  const lower = r.method.toLowerCase();
  const direct = ["get", "post", "put", "patch", "delete", "head", "options"].includes(lower);
  const args: string[] = [];
  if (!direct) args.push(py(r.method));
  args.push(py(r.url));
  if (r.headers.length)
    args.push(`headers={\n${r.headers.map(([k, v]) => `        ${py(k)}: ${py(v)}`).join(",\n")}\n    }`);
  const b = r.body;
  const json = parsedJson(r);
  if (b.type === "text") {
    args.push(isObject(json) ? `json=${indent(pyLiteral(json, 1), 0)}` : `data=${py(b.text)}`);
  } else if (b.type === "form") {
    const dup = new Set(b.fields.map(([k]) => k)).size !== b.fields.length;
    args.push(
      dup
        ? `data=[${b.fields.map(([k, v]) => `(${py(k)}, ${py(v)})`).join(", ")}]`
        : `data={\n${b.fields.map(([k, v]) => `        ${py(k)}: ${py(v)}`).join(",\n")}\n    }`
    );
  } else if (b.type === "multipart") {
    args.push(
      `files=[\n${b.fields
        .map((f) =>
          f.isFile
            ? `        (${py(f.name)}, open(${py(f.value)}, "rb"))`
            : `        (${py(f.name)}, (None, ${py(f.value)}))`
        )
        .join(",\n")}\n    ]`
    );
  } else if (b.type === "file") {
    args.push(`data=open(${py(b.path)}, "rb")`);
  }
  if (!r.options.followRedirects) args.push("allow_redirects=False");
  if (r.options.insecureTls) args.push("verify=False");
  const fn = direct ? `requests.${lower}` : "requests.request";
  return [
    "import requests",
    "",
    `response = ${fn}(\n    ${args.join(",\n    ")},\n)`,
    "print(response.status_code)",
    "print(response.text)"
  ].join("\n");
}

// ---- PowerShell ----

const ps = (s: string): string => "'" + s.replace(/'/g, "''") + "'";
const psMethod = (m: string): string => m.charAt(0) + m.slice(1).toLowerCase();

export function toPowerShell(r: PreparedRequest): string {
  const lines: string[] = [];
  const contentType = getHeader(r.headers, "content-type");
  const headers = r.headers.filter(([k]) => k.toLowerCase() !== "content-type");
  if (headers.length) {
    lines.push("$headers = @{", ...headers.map(([k, v]) => `    ${ps(k)} = ${ps(v)}`), "}");
  }
  const b = r.body;
  const extra: string[] = [];
  if (b.type === "text") {
    lines.push(`$body = ${ps(b.text)}`);
    extra.push("-Body $body");
  } else if (b.type === "form") {
    lines.push("$body = @{", ...b.fields.map(([k, v]) => `    ${ps(k)} = ${ps(v)}`), "}");
    extra.push("-Body $body");
  } else if (b.type === "multipart") {
    lines.push(
      "$form = @{",
      ...b.fields.map((f) => `    ${ps(f.name)} = ${f.isFile ? `Get-Item -Path ${ps(f.value)}` : ps(f.value)}`),
      "}"
    );
    extra.push("-Form $form");
  } else if (b.type === "file") {
    extra.push(`-InFile ${ps(b.path)}`);
  }
  const parts = [`Invoke-RestMethod -Uri ${ps(r.url)} -Method ${psMethod(r.method)}`];
  if (headers.length) parts.push("-Headers $headers");
  if (contentType && b.type !== "multipart") parts.push(`-ContentType ${ps(contentType)}`);
  parts.push(...extra);
  if (!r.options.followRedirects) parts.push("-MaximumRedirection 0");
  if (r.options.insecureTls) parts.push("-SkipCertificateCheck");
  lines.push(`$response = ${parts.join(" ")}`, "$response");
  return lines.join("\n");
}

// ---- C# ----

const cs = (s: string): string => JSON.stringify(s);

export function toCSharp(r: PreparedRequest): string {
  const lines: string[] = [];
  const handlerOpts: string[] = [];
  if (!r.options.followRedirects) handlerOpts.push("AllowAutoRedirect = false");
  if (r.options.insecureTls)
    handlerOpts.push(
      "ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator"
    );
  if (handlerOpts.length) {
    lines.push(
      "var handler = new HttpClientHandler",
      "{",
      ...handlerOpts.map((o, i) => `    ${o}${i < handlerOpts.length - 1 ? "," : ""}`),
      "};"
    );
    lines.push("using var client = new HttpClient(handler);");
  } else lines.push("using var client = new HttpClient();");
  const known: Record<string, string> = {
    GET: "Get",
    POST: "Post",
    PUT: "Put",
    PATCH: "Patch",
    DELETE: "Delete",
    HEAD: "Head",
    OPTIONS: "Options"
  };
  const method = known[r.method] ? `HttpMethod.${known[r.method]}` : `new HttpMethod(${cs(r.method)})`;
  lines.push(`using var request = new HttpRequestMessage(${method}, ${cs(r.url)});`);
  const contentType = getHeader(r.headers, "content-type");
  for (const [k, v] of r.headers) {
    if (k.toLowerCase() === "content-type") continue;
    lines.push(`request.Headers.TryAddWithoutValidation(${cs(k)}, ${cs(v)});`);
  }
  const b = r.body;
  if (b.type === "text") {
    const media = contentType ? `, ${cs(contentType.split(";")[0].trim())}` : "";
    lines.push(`request.Content = new StringContent(${cs(b.text)}, System.Text.Encoding.UTF8${media});`);
  } else if (b.type === "form") {
    lines.push(
      "request.Content = new FormUrlEncodedContent(new[]",
      "{",
      ...b.fields.map(([k, v]) => `    new KeyValuePair<string, string>(${cs(k)}, ${cs(v)}),`),
      "});"
    );
  } else if (b.type === "multipart") {
    lines.push("var content = new MultipartFormDataContent();");
    for (const f of b.fields) {
      if (f.isFile)
        lines.push(
          `content.Add(new ByteArrayContent(File.ReadAllBytes(${cs(f.value)})), ${cs(f.name)}, ${cs(f.value.split(/[\\/]/).pop() ?? "file")});`
        );
      else lines.push(`content.Add(new StringContent(${cs(f.value)}), ${cs(f.name)});`);
    }
    lines.push("request.Content = content;");
  } else if (b.type === "file") {
    lines.push(`request.Content = new ByteArrayContent(File.ReadAllBytes(${cs(b.path)}));`);
    if (contentType)
      lines.push(
        `request.Content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(${cs(contentType)});`
      );
  }
  lines.push(
    "using var response = await client.SendAsync(request);",
    "Console.WriteLine((int)response.StatusCode);",
    "Console.WriteLine(await response.Content.ReadAsStringAsync());"
  );
  return lines.join("\n");
}
