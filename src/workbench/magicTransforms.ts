// Extra Toolbox transforms that the Magic features lean on: JWT payload, query strings, epoch to ISO, identifier
// and network inspectors, colours, a small YAML reader, a cURL reader and the Magic decode itself.
// Pure functions, no VS Code imports. They only use types from transforms.ts, so there is no import cycle.

import type { Transform, TransformResult } from "./transforms";
import { decodeJwt } from "../tools/developer/jwt";
import { timestampToDate } from "../tools/encoding/timestamps";
import { decodeUlidTime } from "../tools/generators/ulid";
import { magicDecode } from "./magic";

const fail = (message: string): TransformResult => ({ ok: false, message });
const ok = (text: string): TransformResult => ({ ok: true, text });
const pretty = (v: unknown): string => JSON.stringify(v, null, 2);

// ---- JWT payload ----

export function jwtPayload(input: string): TransformResult {
  const r = decodeJwt(input);
  return r.ok ? ok(pretty(r.value.payload)) : fail(r.message);
}

// ---- Query string to JSON ----

export function queryToJson(input: string): TransformResult {
  let q = input.trim();
  const qm = q.indexOf("?");
  if (qm >= 0) q = q.slice(qm + 1);
  else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(q)) q = "";
  const hash = q.indexOf("#");
  if (hash >= 0) q = q.slice(0, hash);
  const out: Record<string, string | string[]> = Object.create(null) as Record<string, string | string[]>;
  try {
    for (const pair of q.split("&")) {
      if (pair === "") continue;
      const eq = pair.indexOf("=");
      const dec = (x: string): string => decodeURIComponent(x.replace(/\+/g, " "));
      let key = dec(eq < 0 ? pair : pair.slice(0, eq));
      const value = eq < 0 ? "" : dec(pair.slice(eq + 1));
      const forceArray = key.endsWith("[]");
      if (forceArray) key = key.slice(0, -2);
      const prev = out[key];
      if (prev === undefined) out[key] = forceArray ? [value] : value;
      else out[key] = Array.isArray(prev) ? [...prev, value] : [prev, value];
    }
  } catch {
    return fail("Malformed percent-encoding in the query string.");
  }
  if (Object.keys(out).length === 0) return fail("No key=value pairs found.");
  return ok(pretty(out));
}

// ---- Epoch to ISO ----

export function epochToIso(input: string): TransformResult {
  const rows = input.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (rows.length === 0) return ok("");
  const out: string[] = [];
  for (const row of rows) {
    const r = timestampToDate(row);
    if (!r.ok) return fail(`${row.trim().slice(0, 40)}: ${r.message}`);
    out.push(r.value.date.toISOString());
  }
  return ok(out.join("\n"));
}

// ---- UUID and ULID ----

const UUID_EPOCH_OFFSET_MS = 12219292800000n; // 1582-10-15 to 1970-01-01

export function inspectId(input: string): TransformResult {
  const s = input.trim();
  const rows: string[] = [];
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
    const hex = s.replace(/-/g, "").toLowerCase();
    if (/^0+$/.test(hex)) return ok("Nil UUID (all zeros)");
    if (/^f+$/.test(hex)) return ok("Max UUID (all ones)");
    const version = parseInt(hex[12], 16);
    const variantNibble = parseInt(hex[16], 16);
    const variant =
      variantNibble >= 8 && variantNibble <= 11 ? "RFC 4122 / 9562" : variantNibble < 8 ? "NCS (legacy)" : "other";
    rows.push("Type: UUID", `Version: ${version}`, `Variant: ${variant}`);
    let ms: bigint | undefined;
    if (version === 1) {
      const ticks = BigInt("0x" + hex.slice(13, 16) + hex.slice(8, 12) + hex.slice(0, 8));
      ms = ticks / 10000n - UUID_EPOCH_OFFSET_MS;
    } else if (version === 6) {
      const ticks = BigInt("0x" + hex.slice(0, 8) + hex.slice(8, 12) + hex.slice(13, 16));
      ms = ticks / 10000n - UUID_EPOCH_OFFSET_MS;
    } else if (version === 7) {
      ms = BigInt("0x" + hex.slice(0, 12));
    }
    if (ms !== undefined) {
      const d = new Date(Number(ms));
      if (!Number.isNaN(d.getTime())) rows.push(`Created: ${d.toISOString()}`);
    } else if (version === 4) rows.push("Random: yes, 122 random bits, no embedded time");
    else if (version === 3 || version === 5) rows.push("Name based: a hash of a namespace and a name");
    rows.push(`Canonical: ${hex.replace(/(.{8})(.{4})(.{4})(.{4})(.{12})/, "$1-$2-$3-$4-$5")}`);
    return ok(rows.join("\n"));
  }
  if (/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(s)) {
    const t = decodeUlidTime(s);
    if (t === undefined) return fail("Not a valid ULID.");
    const d = new Date(t);
    return ok(
      [
        "Type: ULID",
        `Created: ${Number.isNaN(d.getTime()) ? "out of range" : d.toISOString()}`,
        `Random part: ${s.slice(10).toUpperCase()}`
      ].join("\n")
    );
  }
  return fail("Enter a UUID (8-4-4-4-12 hex digits) or a 26 character ULID.");
}

// ---- Colours ----

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number): number => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export function convertColor(input: string): TransformResult {
  const s = input.trim();
  let r: number, g: number, b: number;
  let a = 1;
  let m: RegExpExecArray | null;
  if ((m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s))) {
    let h = m[1];
    if (h.length <= 4) h = h.replace(/./g, (c) => c + c);
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = Math.round((parseInt(h.slice(6, 8), 16) / 255) * 100) / 100;
  } else if ((m = /^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s))) {
    const ch = (v: string): number =>
      Math.max(0, Math.min(255, Math.round(v.endsWith("%") ? (parseFloat(v) / 100) * 255 : parseFloat(v))));
    [r, g, b] = [ch(m[1]), ch(m[2]), ch(m[3])];
    if (m[4] !== undefined)
      a = Math.max(0, Math.min(1, m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])));
  } else if (
    (m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(s))
  ) {
    [r, g, b] = hslToRgb(
      ((parseFloat(m[1]) % 360) + 360) % 360,
      Math.min(1, parseFloat(m[2]) / 100),
      Math.min(1, parseFloat(m[3]) / 100)
    );
    if (m[4] !== undefined)
      a = Math.max(0, Math.min(1, m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4])));
  } else {
    return fail("Enter a colour such as #1f6feb, rgb(31, 111, 235) or hsl(215, 80%, 52%).");
  }
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r / 255) h = ((g - b) / 255 / d + (g < b ? 6 : 0)) * 60;
    else if (max === g / 255) h = ((b - r) / 255 / d + 2) * 60;
    else h = ((r - g) / 255 / d + 4) * 60;
  }
  const sat = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  const alpha = a < 1 ? `\nAlpha: ${a}` : "";
  return ok(
    `HEX: ${hex}\nRGB: rgb(${r}, ${g}, ${b})\nHSL: hsl(${Math.round(h)}, ${Math.round(sat * 100)}%, ${Math.round(l * 100)}%)${alpha}`
  );
}

// ---- YAML (a practical subset) ----

interface YLine {
  indent: number;
  text: string;
}

function stripComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}

function yamlScalar(raw: string): unknown {
  const t = raw.trim();
  if (t === "" || t === "~" || t === "null") return null;
  if (t === "true") return true;
  if (t === "false") return false;
  if (/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t)) return Number(t);
  if (t[0] === '"') {
    try {
      return JSON.parse(t);
    } catch {
      throw new Error(`Bad quoted string: ${t.slice(0, 30)}`);
    }
  }
  if (t[0] === "'" && t.endsWith("'") && t.length >= 2) return t.slice(1, -1).replace(/''/g, "'");
  if (t[0] === "[" || t[0] === "{") {
    try {
      return JSON.parse(t);
    } catch {
      if (t[0] === "[" && t.endsWith("]")) {
        const inner = t.slice(1, -1).trim();
        return inner === "" ? [] : inner.split(",").map((x) => yamlScalar(x));
      }
      throw new Error(`Unsupported inline value: ${t.slice(0, 30)}`);
    }
  }
  if (/^[|>][+-]?$/.test(t)) throw new Error("Block scalars (| and >) are not supported.");
  if (/^[&*!]/.test(t)) throw new Error("Anchors, aliases and tags are not supported.");
  return t;
}

const KEY = /^("(?:[^"\\]|\\.)*"|'[^']*'|[^\s:#'"][^:#]*?)\s*:(?:\s+(.*))?$/;

export function yamlToJson(input: string): TransformResult {
  const items: YLine[] = [];
  for (const rawLine of input.split(/\r?\n/)) {
    const line = stripComment(rawLine).replace(/\s+$/, "");
    if (line.trim() === "" || /^---\s*$/.test(line) || /^\.\.\.\s*$/.test(line)) continue;
    if (/^\s*\t/.test(line)) return fail("Tabs cannot indent YAML. Use spaces.");
    items.push({ indent: line.length - line.trimStart().length, text: line.trim() });
  }
  if (items.length === 0) return ok("");
  let pos = 0;

  const isItem = (t: string): boolean => t === "-" || t.startsWith("- ");

  function block(indent: number): unknown {
    if (isItem(items[pos].text)) return list(indent);
    if (KEY.test(items[pos].text)) return map(indent);
    return yamlScalar(items[pos++].text);
  }
  function child(parentIndent: number, allowSame: boolean): unknown {
    const next = items[pos];
    if (next && (next.indent > parentIndent || (allowSame && next.indent === parentIndent && isItem(next.text)))) {
      return block(next.indent);
    }
    return null;
  }
  function map(indent: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    while (pos < items.length && items[pos].indent === indent && !isItem(items[pos].text)) {
      const m = KEY.exec(items[pos].text);
      if (!m) throw new Error(`Cannot read this line: ${items[pos].text.slice(0, 40)}`);
      pos++;
      const keyRaw = m[1];
      const key =
        keyRaw[0] === '"' ? String(JSON.parse(keyRaw)) : keyRaw[0] === "'" ? keyRaw.slice(1, -1) : keyRaw.trim();
      const rest = m[2];
      out[key] = rest === undefined || rest.trim() === "" ? child(indent, true) : yamlScalar(rest);
    }
    if (pos < items.length && items[pos].indent > indent)
      throw new Error(`Unexpected indentation near: ${items[pos].text.slice(0, 40)}`);
    return out;
  }
  function list(indent: number): unknown[] {
    const out: unknown[] = [];
    while (pos < items.length && items[pos].indent === indent && isItem(items[pos].text)) {
      const rest = items[pos].text.slice(1).trimStart();
      if (rest === "") {
        pos++;
        out.push(child(indent, false));
      } else if (KEY.test(rest) && !/^["'[{]/.test(rest)) {
        items[pos] = { indent: indent + (items[pos].text.length - rest.length), text: rest };
        out.push(map(items[pos].indent));
      } else {
        pos++;
        out.push(yamlScalar(rest));
      }
    }
    return out;
  }

  try {
    const v = block(items[0].indent);
    if (pos < items.length) return fail(`Could not read the line: ${items[pos].text.slice(0, 40)}`);
    return ok(pretty(v));
  } catch (err) {
    return fail(err instanceof Error ? err.message : "Could not read the YAML.");
  }
}

// ---- cURL ----

function shellWords(input: string): string[] | undefined {
  const words: string[] = [];
  let cur = "";
  let has = false;
  const s = input.replace(/\\\r?\n/g, " ").replace(/\^\r?\n/g, " ");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end < 0) return undefined;
      cur += s.slice(i + 1, end);
      i = end;
      has = true;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== '"'; j++) {
        if (s[j] === "\\" && j + 1 < s.length && /["\\$`]/.test(s[j + 1])) j++;
        cur += s[j];
      }
      if (j >= s.length) return undefined;
      i = j;
      has = true;
    } else if (/\s/.test(c)) {
      if (has) words.push(cur);
      cur = "";
      has = false;
    } else if (c === "\\" && i + 1 < s.length) {
      cur += s[++i];
      has = true;
    } else {
      cur += c;
      has = true;
    }
  }
  if (has) words.push(cur);
  return words;
}

export function parseCurl(input: string): TransformResult {
  const words = shellWords(input.trim());
  if (!words || words.length === 0 || words[0] !== "curl") return fail('Enter a command that starts with "curl".');
  let method: string | undefined;
  let url = "";
  const headers: Record<string, string> = {};
  const data: string[] = [];
  let user: string | undefined;
  const flagsWithValue = new Set([
    "-o",
    "--output",
    "-m",
    "--max-time",
    "--connect-timeout",
    "-w",
    "--write-out",
    "-e",
    "--referer",
    "--proxy",
    "-x",
    "--retry",
    "--cacert",
    "--cert",
    "--key"
  ]);
  for (let i = 1; i < words.length; i++) {
    const w = words[i];
    const next = (): string => words[++i] ?? "";
    if (w === "-X" || w === "--request") method = next().toUpperCase();
    else if (w === "-H" || w === "--header") {
      const h = next();
      const c = h.indexOf(":");
      if (c > 0) headers[h.slice(0, c).trim()] = h.slice(c + 1).trim();
    } else if (/^(-d|--data|--data-raw|--data-binary|--data-ascii|--data-urlencode)$/.test(w)) data.push(next());
    else if (w === "-u" || w === "--user") user = next();
    else if (w === "-A" || w === "--user-agent") headers["User-Agent"] = next();
    else if (w === "-b" || w === "--cookie") headers["Cookie"] = next();
    else if (w === "--url") url = next();
    else if (w === "-I" || w === "--head") method = "HEAD";
    else if (w === "-G" || w === "--get") method = method ?? "GET";
    else if (flagsWithValue.has(w)) next();
    else if (w.startsWith("-")) continue;
    else if (!url) url = w;
  }
  if (!url) return fail("No URL found in the command.");
  const body = data.length ? data.join("&") : undefined;
  const result: Record<string, unknown> = {
    method: method ?? (body !== undefined ? "POST" : "GET"),
    url,
    headers
  };
  if (user !== undefined) result.basicAuthUser = user.split(":")[0];
  if (body !== undefined) {
    try {
      result.body = JSON.parse(body);
    } catch {
      result.body = body;
    }
  }
  return ok(pretty(result));
}

// ---- Semantic version ----

export function inspectSemver(input: string): TransformResult {
  const m = /^([v^~]?)(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(input.trim());
  if (!m) return fail("Enter a version such as 1.4.2, v2.0.0-beta.1 or ^3.1.0.");
  const [major, minor, patch] = [Number(m[2]), Number(m[3]), Number(m[4])];
  const rows = [`Major: ${major}`, `Minor: ${minor}`, `Patch: ${patch}`];
  if (m[5]) rows.push(`Pre-release: ${m[5]}`);
  if (m[6]) rows.push(`Build: ${m[6]}`);
  if (m[1] === "^") rows.push(`Range: ^ accepts >=${major}.${minor}.${patch} and <${major + 1}.0.0`);
  if (m[1] === "~") rows.push(`Range: ~ accepts >=${major}.${minor}.${patch} and <${major}.${minor + 1}.0`);
  rows.push(
    "",
    `Next patch: ${major}.${minor}.${patch + 1}`,
    `Next minor: ${major}.${minor + 1}.0`,
    `Next major: ${major + 1}.0.0`
  );
  return ok(rows.join("\n"));
}

// ---- IP addresses ----

const toIpv4 = (n: number): string => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join(".");

function expandIpv6(addr: string): string | undefined {
  let a = addr;
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (v4) {
    const o = v4[1].split(".").map(Number);
    if (o.some((x) => x > 255)) return undefined;
    a = a.slice(0, -v4[1].length) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = a.split("::");
  if (halves.length > 2) return undefined;
  const head = halves[0] === "" ? [] : halves[0].split(":");
  const tail = halves.length === 2 && halves[1] !== "" ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return undefined;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-fA-F]{1,4}$/.test(g))) return undefined;
  return groups.map((g) => g.toLowerCase().padStart(4, "0")).join(":");
}

export function inspectIp(input: string): TransformResult {
  const s = input.trim();
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/(\d{1,2}))?$/.exec(s);
  if (v4) {
    const o = v4.slice(1, 5).map(Number);
    if (o.some((x) => x > 255)) return fail("Each part of an IPv4 address is 0 to 255.");
    const n = ((o[0] << 24) | (o[1] << 16) | (o[2] << 8) | o[3]) >>> 0;
    const kind =
      o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168)
        ? "Private (RFC 1918)"
        : o[0] === 127
          ? "Loopback"
          : o[0] === 169 && o[1] === 254
            ? "Link-local"
            : o[0] >= 224 && o[0] <= 239
              ? "Multicast"
              : o[0] === 100 && o[1] >= 64 && o[1] <= 127
                ? "Carrier-grade NAT"
                : "Public";
    const rows = [
      `Address: ${toIpv4(n)}`,
      `Type: ${kind}`,
      `Integer: ${n}`,
      `Hex: 0x${n.toString(16).padStart(8, "0")}`,
      `Binary: ${o.map((x) => x.toString(2).padStart(8, "0")).join(".")}`
    ];
    if (v4[5] !== undefined) {
      const bits = Number(v4[5]);
      if (bits > 32) return fail("An IPv4 prefix is 0 to 32.");
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
      const net = (n & mask) >>> 0;
      const bcast = (net | (~mask >>> 0)) >>> 0;
      const hosts = bits >= 31 ? 2 ** (32 - bits) : 2 ** (32 - bits) - 2;
      rows.push(
        "",
        `Network: ${toIpv4(net)}/${bits}`,
        `Netmask: ${toIpv4(mask)}`,
        `Broadcast: ${toIpv4(bcast)}`,
        `First host: ${toIpv4(bits >= 31 ? net : net + 1)}`,
        `Last host: ${toIpv4(bits >= 31 ? bcast : bcast - 1)}`,
        `Usable hosts: ${hosts}`
      );
    }
    return ok(rows.join("\n"));
  }
  const v6 = /^([0-9a-fA-F:.]+)(?:\/(\d{1,3}))?$/.exec(s);
  if (v6 && v6[1].includes(":")) {
    const full = expandIpv6(v6[1]);
    if (!full) return fail("Not a valid IPv6 address.");
    const rows = [
      `Expanded: ${full}`,
      `Compressed: ${full
        .replace(/(^|:)0{1,3}/g, "$1")
        .replace(/(?:^|:)(?:0(?::|$)){2,}/, "::")
        .replace(/:{3,}/, "::")}`
    ];
    if (full === "0000:0000:0000:0000:0000:0000:0000:0001") rows.push("Type: Loopback");
    else if (full.startsWith("fe80")) rows.push("Type: Link-local");
    else if (/^f[cd]/.test(full)) rows.push("Type: Unique local (private)");
    else if (full.startsWith("ff")) rows.push("Type: Multicast");
    if (v6[2] !== undefined) {
      if (Number(v6[2]) > 128) return fail("An IPv6 prefix is 0 to 128.");
      rows.push(`Prefix length: ${v6[2]}`, `Addresses in network: 2^${128 - Number(v6[2])}`);
    }
    return ok(rows.join("\n"));
  }
  return fail("Enter an IPv4 address, an IPv6 address or a CIDR block such as 10.0.0.0/8.");
}

// ---- Email list ----

export function emailList(input: string): TransformResult {
  const parts = input
    .split(/[\s,;]+/)
    .map((p) => p.replace(/^[<"']+|[>"']+$/g, ""))
    .filter(Boolean);
  if (parts.length === 0) return ok("");
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const p of parts) (/^[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}$/.test(p) ? valid : invalid).push(p);
  const unique = [
    ...new Set(valid.map((v) => v.slice(0, v.lastIndexOf("@")) + "@" + v.slice(v.lastIndexOf("@") + 1).toLowerCase()))
  ];
  const rows = [
    `${parts.length} entries: ${unique.length} unique valid, ${valid.length - unique.length} duplicates, ${invalid.length} invalid`
  ];
  if (unique.length) rows.push("", "Valid (domain in lower case):", ...unique);
  if (invalid.length) rows.push("", "Invalid:", ...invalid);
  return ok(rows.join("\n"));
}

// ---- Magic decode ----

export function magicText(input: string): TransformResult {
  if (input.trim() === "") return ok("");
  const r = magicDecode(input);
  if (r.steps.length === 0) return ok(input);
  return ok(r.final);
}

export const MAGIC_TRANSFORMS: readonly Transform[] = [
  {
    id: "recipe",
    label: "Recipe builder",
    group: "Magic",
    hint: "Text to run through the recipe",
    // The builder runs steps through the recipe runner. Standing alone, the tool passes the text through.
    run: ok
  },
  {
    id: "magic",
    label: "Magic decode",
    group: "Magic",
    hint: "Paste anything. Layers of encoding are peeled off step by step.",
    run: magicText
  },
  {
    id: "jwt-payload",
    label: "JWT payload",
    group: "Inspect",
    hint: "Paste a token. The signature is not checked.",
    run: jwtPayload
  },
  {
    id: "query-to-json",
    label: "Query string to JSON",
    group: "Convert",
    hint: "a=1&b=two, or a full URL",
    run: queryToJson
  },
  {
    id: "epoch-to-iso",
    label: "Epoch to ISO date",
    group: "Convert",
    hint: "Seconds or milliseconds, one per line",
    run: epochToIso
  },
  { id: "id-inspect", label: "UUID and ULID inspector", group: "Inspect", hint: "A UUID or ULID", run: inspectId },
  {
    id: "color-convert",
    label: "Colour converter",
    group: "Convert",
    hint: "#1f6feb, rgb(31, 111, 235) or hsl(215, 80%, 52%)",
    run: convertColor
  },
  {
    id: "yaml-to-json",
    label: "YAML to JSON",
    group: "Convert",
    hint: "Maps, lists and plain values. Anchors and block scalars are not supported.",
    run: yamlToJson
  },
  { id: "curl-parse", label: "cURL command reader", group: "Inspect", hint: "Paste a curl command", run: parseCurl },
  {
    id: "semver-inspect",
    label: "Semantic version",
    group: "Inspect",
    hint: "1.4.2, v2.0.0-beta.1 or ^3.1.0",
    run: inspectSemver
  },
  {
    id: "ip-inspect",
    label: "IP address and CIDR",
    group: "Inspect",
    hint: "10.0.0.0/8 or 2001:db8::1",
    run: inspectIp
  },
  {
    id: "email-list",
    label: "Email list cleaner",
    group: "Text",
    hint: "Addresses separated by commas, semicolons or lines",
    run: emailList
  }
];
