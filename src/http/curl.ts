// cURL command parser. Handles quotes ('...', "...", $'...'), line continuations and the options developers
// actually paste from browsers, docs and terminals. Unknown options are skipped with a warning.

import { splitUrlQuery } from "./prepare";
import { emptyRequest, KV, MultipartField, RequestSpec } from "./types";

export function tokenize(input: string): string[] {
  const out: string[] = [];
  let cur = "";
  let has = false;
  let i = 0;
  const s = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ");
  const push = (): void => {
    if (has) out.push(cur);
    cur = "";
    has = false;
  };
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      push();
      i++;
    } else if (c === "'") {
      has = true;
      const end = s.indexOf("'", i + 1);
      const stop = end < 0 ? s.length : end;
      cur += s.slice(i + 1, stop);
      i = stop + 1;
    } else if (c === "$" && s[i + 1] === "'") {
      has = true;
      i += 2;
      while (i < s.length && s[i] !== "'") {
        if (s[i] === "\\" && i + 1 < s.length) {
          const n = s[i + 1];
          const simple: Record<string, string> = { n: "\n", r: "\r", t: "\t", "\\": "\\", "'": "'", '"': '"' };
          if (n in simple) {
            cur += simple[n];
            i += 2;
          } else if (n === "x" && /^[0-9a-fA-F]{1,2}/.test(s.slice(i + 2, i + 4))) {
            const hex = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i + 2, i + 4))![0];
            cur += String.fromCharCode(parseInt(hex, 16));
            i += 2 + hex.length;
          } else if (n === "u" && /^[0-9a-fA-F]{4}/.test(s.slice(i + 2, i + 6))) {
            cur += String.fromCharCode(parseInt(s.slice(i + 2, i + 6), 16));
            i += 6;
          } else {
            cur += n;
            i += 2;
          }
        } else {
          cur += s[i++];
        }
      }
      i++;
    } else if (c === '"') {
      has = true;
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === "\\" && i + 1 < s.length && /["\\$`]/.test(s[i + 1])) {
          cur += s[i + 1];
          i += 2;
        } else {
          cur += s[i++];
        }
      }
      i++;
    } else if (c === "\\" && i + 1 < s.length) {
      has = true;
      cur += s[i + 1];
      i += 2;
    } else {
      has = true;
      cur += c;
      i++;
    }
  }
  push();
  return out;
}

export interface CurlResult {
  request: RequestSpec;
  warnings: string[];
}

// Options that take a value we do not use. Listed so the value is not mistaken for the URL.
const SKIP_WITH_VALUE = new Set([
  "-o",
  "--output",
  "-w",
  "--write-out",
  "--connect-timeout",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "-x",
  "--proxy",
  "--cert",
  "--key",
  "--cacert",
  "--capath",
  "-c",
  "--cookie-jar",
  "--max-redirs",
  "--resolve",
  "-K",
  "--config",
  "--interface",
  "--limit-rate",
  "-T",
  "--upload-file",
  "-E",
  "--proxy-user",
  "-U",
  "--user-agent-ignored",
  "--http-version-ignored",
  "-D",
  "--dump-header",
  "-y",
  "--speed-time",
  "-Y",
  "--speed-limit",
  "--oauth2-bearer-ignored",
  "--aws-sigv4",
  "--proto",
  "--tls-max",
  "--ciphers"
]);

const SHORT_WITH_VALUE = new Set([
  "X",
  "H",
  "d",
  "F",
  "u",
  "A",
  "e",
  "b",
  "m",
  "o",
  "w",
  "x",
  "c",
  "K",
  "T",
  "E",
  "U",
  "D",
  "y",
  "Y"
]);

const LONG_ALIASES: Record<string, string> = {
  "--request": "-X",
  "--header": "-H",
  "--data": "-d",
  "--data-ascii": "-d",
  "--form": "-F",
  "--user": "-u",
  "--user-agent": "-A",
  "--referer": "-e",
  "--cookie": "-b",
  "--max-time": "-m",
  "--insecure": "-k",
  "--location": "-L",
  "--get": "-G",
  "--head": "-I"
};

function safeJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function urlDecodeForm(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

export function parseCurl(command: string): CurlResult {
  const warnings: string[] = [];
  const request = emptyRequest();
  request.options.followRedirects = false; // curl only follows redirects with -L

  let tokens = tokenize(command.trim());
  while (tokens.length && (tokens[0] === "$" || tokens[0] === "sudo")) tokens = tokens.slice(1);
  if (tokens[0] && /^curl(\.exe)?$/i.test(tokens[0])) tokens = tokens.slice(1);

  let method: string | undefined;
  let url: string | undefined;
  const headers: KV[] = [];
  const dataParts: string[] = [];
  const urlencoded: string[] = [];
  const forms: MultipartField[] = [];
  let jsonFlag = false;
  let getMode = false;
  let head = false;
  let fileBody: string | undefined;

  const addHeader = (raw: string): void => {
    const idx = raw.indexOf(":");
    if (idx < 0) {
      if (raw.endsWith(";")) headers.push({ key: raw.slice(0, -1).trim(), value: "", enabled: true });
      return;
    }
    const key = raw.slice(0, idx).trim();
    if (key.startsWith(":")) return; // HTTP/2 pseudo-header copied from browsers
    headers.push({ key, value: raw.slice(idx + 1).trim(), enabled: true });
  };

  const applyOption = (opt: string, value: string | undefined): void => {
    switch (opt) {
      case "-X":
        method = (value ?? "").toUpperCase();
        break;
      case "-H":
        if (value !== undefined) addHeader(value);
        break;
      case "-d":
      case "--data-binary":
        if (value !== undefined && value.length > 1 && value.startsWith("@")) fileBody = value.slice(1);
        else if (value !== undefined) dataParts.push(value);
        break;
      case "--data-raw":
        if (value !== undefined) dataParts.push(value);
        break;
      case "--data-urlencode": {
        if (value === undefined) break;
        const eq = value.indexOf("=");
        if (eq > 0) urlencoded.push(`${value.slice(0, eq)}=${encodeURIComponent(value.slice(eq + 1))}`);
        else if (eq === 0) urlencoded.push(encodeURIComponent(value.slice(1)));
        else urlencoded.push(encodeURIComponent(value));
        break;
      }
      case "--json":
        if (value !== undefined) {
          dataParts.push(value);
          jsonFlag = true;
        }
        break;
      case "-F":
      case "--form-string": {
        if (value === undefined) break;
        const eq = value.indexOf("=");
        if (eq < 0) break;
        const key = value.slice(0, eq);
        let v = value.slice(eq + 1);
        const isFile = opt === "-F" && (v.startsWith("@") || v.startsWith("<"));
        if (isFile) v = v.slice(1).replace(/;type=.*$/, "");
        else if (opt === "-F") v = v.replace(/;type=[^;]*$/, "");
        forms.push({ key, value: v, enabled: true, file: isFile });
        break;
      }
      case "-u": {
        if (value === undefined) break;
        const c = value.indexOf(":");
        request.auth =
          c < 0
            ? { kind: "basic", username: value, password: "" }
            : { kind: "basic", username: value.slice(0, c), password: value.slice(c + 1) };
        break;
      }
      case "-A":
        if (value !== undefined) headers.push({ key: "User-Agent", value, enabled: true });
        break;
      case "-e":
        if (value !== undefined) headers.push({ key: "Referer", value, enabled: true });
        break;
      case "-b":
        if (value !== undefined && value.includes("=")) headers.push({ key: "Cookie", value, enabled: true });
        break;
      case "-m": {
        const secs = Number(value);
        if (Number.isFinite(secs) && secs > 0) request.options.timeoutMs = Math.round(secs * 1000);
        break;
      }
      case "-k":
        request.options.insecureTls = true;
        break;
      case "-L":
        request.options.followRedirects = true;
        break;
      case "-G":
        getMode = true;
        break;
      case "-I":
        head = true;
        break;
      case "--url":
        if (value !== undefined) url = value;
        break;
      default:
        break;
    }
  };

  const NEEDS_VALUE = new Set([
    "-X",
    "-H",
    "-d",
    "--data-raw",
    "--data-binary",
    "--data-urlencode",
    "--json",
    "-F",
    "--form-string",
    "-u",
    "-A",
    "-e",
    "-b",
    "-m",
    "--url"
  ]);

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "--") {
      if (!url && tokens[i + 1]) url = tokens[++i];
      continue;
    }
    if (t.startsWith("--")) {
      const eq = t.indexOf("=");
      let name = eq > 0 ? t.slice(0, eq) : t;
      let value: string | undefined = eq > 0 ? t.slice(eq + 1) : undefined;
      name = LONG_ALIASES[name] ?? name;
      if (NEEDS_VALUE.has(name)) {
        if (value === undefined) value = tokens[++i];
        applyOption(name, value);
      } else if (SKIP_WITH_VALUE.has(name)) {
        if (value === undefined) i++;
      } else if (name === "-k" || name === "-L" || name === "-G" || name === "-I") {
        applyOption(name, undefined);
      } else if (
        [
          "--compressed",
          "--silent",
          "--show-error",
          "--verbose",
          "--include",
          "--fail",
          "--globoff",
          "--no-keepalive",
          "--http1.1",
          "--http2",
          "--location-trusted",
          "--progress-bar",
          "--no-progress-meter",
          "--fail-with-body",
          "--tr-encoding",
          "--ipv4",
          "--ipv6",
          "--path-as-is",
          "--raw",
          "--no-buffer",
          "--remote-name",
          "--anyauth",
          "--basic",
          "--digest",
          "--ntlm",
          "--negotiate"
        ].includes(name)
      ) {
        if (name === "--location-trusted") request.options.followRedirects = true;
      } else {
        warnings.push(`Ignored option ${name}`);
      }
      continue;
    }
    if (t.startsWith("-") && t.length > 1) {
      // Short options, possibly combined (-sSL) or with the value attached (-XPOST, -H'x: y').
      for (let j = 1; j < t.length; j++) {
        const ch = t[j];
        const name = "-" + ch;
        if (NEEDS_VALUE.has(name) || SHORT_WITH_VALUE.has(ch)) {
          let value = t.slice(j + 1);
          if (value === "") value = tokens[++i] ?? "";
          if (NEEDS_VALUE.has(name)) applyOption(name, value);
          break;
        }
        if (ch === "k" || ch === "L" || ch === "G" || ch === "I") applyOption(name, undefined);
      }
      continue;
    }
    if (!url) url = t;
    else warnings.push(`Ignored extra URL ${t}`);
  }

  if (!url) {
    warnings.push("No URL found in the command.");
    return { request, warnings };
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !url.startsWith("{{")) url = "http://" + url;

  // Body
  const joinedData = dataParts.join("&");
  const hasData = dataParts.length > 0 || urlencoded.length > 0;
  const allData = [joinedData, ...urlencoded].filter((x) => x !== "").join("&");
  const ctIndex = headers.findIndex((h) => h.key.toLowerCase() === "content-type");
  const ct = ctIndex >= 0 ? headers[ctIndex].value.toLowerCase() : "";

  if (getMode && hasData) {
    // -G turns the data into query parameters.
    const split = splitUrlQuery(url + (url.includes("?") ? "&" : "?") + allData);
    url = split.url;
    request.query = split.query;
  } else if (fileBody !== undefined && !forms.length) {
    request.body = { kind: "file", path: fileBody };
  } else if (forms.length) {
    request.body = { kind: "multipart", fields: forms };
    if (ctIndex >= 0 && ct.startsWith("multipart/form-data")) headers.splice(ctIndex, 1);
  } else if (hasData) {
    if (jsonFlag || ct.includes("json") || (!ct && safeJson(allData) && /^\s*[[{]/.test(allData))) {
      if (ct === "application/json") headers.splice(ctIndex, 1);
      request.body = safeJson(allData) || jsonFlag ? { kind: "json", text: allData } : { kind: "raw", text: allData };
    } else if (ct === "" || ct.startsWith("application/x-www-form-urlencoded")) {
      const looksForm = /^[^=&\s]*=?[^&]*(&[^=&]*=?[^&]*)*$/.test(allData) && !/[\r\n]/.test(allData);
      if (looksForm && allData.includes("=")) {
        request.body = {
          kind: "form",
          fields: allData
            .split("&")
            .filter((p) => p !== "")
            .map((p) => {
              const eq = p.indexOf("=");
              return {
                key: urlDecodeForm(eq < 0 ? p : p.slice(0, eq)),
                value: urlDecodeForm(eq < 0 ? "" : p.slice(eq + 1)),
                enabled: true
              };
            })
        };
        if (ctIndex >= 0) headers.splice(ctIndex, 1);
      } else {
        request.body = { kind: "raw", text: allData };
        if (ctIndex >= 0) headers.splice(ctIndex, 1);
      }
    } else {
      request.body = { kind: "raw", text: allData };
    }
  }

  if (!getMode) {
    const split = splitUrlQuery(url);
    url = split.url;
    request.query = split.query;
  }

  request.url = url;
  request.headers = headers;
  request.method = head ? "HEAD" : (method ?? (request.body.kind !== "none" ? "POST" : "GET"));
  if (method === "") request.method = "GET";
  return { request, warnings };
}
