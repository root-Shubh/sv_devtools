// Parser for `.http` / `.rest` files: requests separated by `###`, then `METHOD url`, headers, a blank line, body.
// `@name = value` lines define file variables. `#` and `//` lines are comments. `< ./file` as the body reads a file.

import { splitUrlQuery } from "./prepare";
import { emptyRequest, RequestSpec } from "./types";

export interface RequestBlock {
  name?: string;
  startLine: number; // first line of the block, 0-based, including its ### line
  endLine: number; // last line of the block, inclusive
  requestLine: number; // line holding `METHOD url`
  method: string;
  url: string;
  headers: { key: string; value: string }[];
  body: string;
  bodyFile?: string;
}

export interface ParsedRequestFile {
  blocks: RequestBlock[];
  variables: Record<string, string>;
}

const METHOD_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE|CONNECT)\s+(\S.*?)(?:\s+HTTP\/[\d.]+)?\s*$/i;
const isComment = (l: string): boolean => /^\s*(#(?!##)|\/\/)/.test(l);
const isSeparator = (l: string): boolean => /^###/.test(l);

export function parseRequestFile(text: string): ParsedRequestFile {
  const lines = text.split(/\r?\n/);
  const variables: Record<string, string> = {};
  const blocks: RequestBlock[] = [];

  // Split into [start, end] ranges at ### lines.
  const ranges: { start: number; end: number; title?: string }[] = [];
  let start = 0;
  let title: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    if (isSeparator(lines[i])) {
      ranges.push({ start, end: i - 1, title });
      start = i;
      title = lines[i].replace(/^#+\s*/, "").trim() || undefined;
    }
  }
  ranges.push({ start, end: lines.length - 1, title });

  for (const range of ranges) {
    let i = range.start;
    if (i <= range.end && isSeparator(lines[i])) i++;
    // Preamble: comments, blanks, variables and `# @name x` tags until the request line.
    let name = range.title;
    let found = -1;
    for (; i <= range.end; i++) {
      const l = lines[i];
      if (l.trim() === "") continue;
      const tag = /^\s*(?:#|\/\/)\s*@name\s+(\S.*)$/.exec(l);
      if (tag) {
        name = tag[1].trim();
        continue;
      }
      if (isComment(l)) continue;
      const v = /^\s*@([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(l);
      if (v) {
        variables[v[1]] = v[2].trim();
        continue;
      }
      found = i;
      break;
    }
    if (found < 0) continue;

    const first = lines[found].trim();
    const m = METHOD_RE.exec(first);
    let method = "GET";
    let url: string;
    if (m) {
      method = m[1].toUpperCase();
      url = m[2].trim();
    } else if (/^\S+$/.test(first) || /^[a-z]+:\/\//i.test(first) || first.startsWith("{{")) {
      url = first.replace(/\s+HTTP\/[\d.]+$/i, "");
    } else continue;

    let j = found + 1;
    // Continuation lines like `  ?page=1` or `  &sort=asc`.
    while (j <= range.end && /^\s+[?&]/.test(lines[j])) url += lines[j++].trim();

    const headers: { key: string; value: string }[] = [];
    for (; j <= range.end; j++) {
      const l = lines[j];
      if (l.trim() === "") break;
      if (isComment(l)) continue;
      const idx = l.indexOf(":");
      if (idx <= 0) break;
      headers.push({ key: l.slice(0, idx).trim(), value: l.slice(idx + 1).trim() });
    }
    // Skip the blank separator line, then take the body up to the end of the block.
    while (j <= range.end && lines[j].trim() === "") j++;
    const bodyLines: string[] = [];
    for (let k = j; k <= range.end; k++) bodyLines.push(lines[k]);
    while (bodyLines.length && bodyLines[bodyLines.length - 1].trim() === "") bodyLines.pop();
    let body = bodyLines.join("\n");
    let bodyFile: string | undefined;
    const fileRef = /^<\s+(\S.*)$/.exec(body.trim());
    if (fileRef && !body.includes("\n")) {
      bodyFile = fileRef[1].trim();
      body = "";
    }
    blocks.push({
      name,
      startLine: range.start,
      endLine: range.end,
      requestLine: found,
      method,
      url,
      headers,
      body,
      bodyFile
    });
  }
  return { blocks, variables };
}

// The block that contains `line`, or the nearest one below it, or the last one above it.
export function findBlockAtLine(blocks: RequestBlock[], line: number): RequestBlock | undefined {
  const inside = blocks.find((b) => line >= b.startLine && line <= b.endLine);
  if (inside) return inside;
  return blocks.find((b) => b.startLine > line) ?? blocks[blocks.length - 1];
}

export function blockToSpec(block: RequestBlock): RequestSpec {
  const spec = emptyRequest();
  spec.name = block.name;
  spec.method = block.method;
  const split = splitUrlQuery(block.url);
  spec.url = split.url;
  spec.query = split.query;
  spec.headers = block.headers.map((h) => ({ key: h.key, value: h.value, enabled: true }));
  const ctIndex = spec.headers.findIndex((h) => h.key.toLowerCase() === "content-type");
  const ct = ctIndex >= 0 ? spec.headers[ctIndex].value.toLowerCase() : "";
  if (block.bodyFile) {
    spec.body = { kind: "file", path: block.bodyFile };
  } else if (block.body !== "") {
    if (ct.startsWith("application/x-www-form-urlencoded")) {
      const flat = block.body
        .split(/\r?\n/)
        .map((l) => l.trim())
        .join("");
      spec.body = {
        kind: "form",
        fields: flat
          .split("&")
          .filter((p) => p !== "")
          .map((p) => {
            const eq = p.indexOf("=");
            const dec = (s: string): string => {
              try {
                return decodeURIComponent(s.replace(/\+/g, " "));
              } catch {
                return s;
              }
            };
            return { key: dec(eq < 0 ? p : p.slice(0, eq)), value: dec(eq < 0 ? "" : p.slice(eq + 1)), enabled: true };
          })
      };
      spec.headers.splice(ctIndex, 1);
    } else if (ct.includes("json") || (ct === "" && /^\s*[[{]/.test(block.body))) {
      spec.body = { kind: "json", text: block.body };
      if (ct === "application/json") spec.headers.splice(ctIndex, 1);
    } else {
      spec.body = { kind: "raw", text: block.body };
    }
  }
  return spec;
}
