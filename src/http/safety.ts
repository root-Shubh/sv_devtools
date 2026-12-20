// Guards against requests to cloud metadata and link-local addresses (169.254.169.254 and friends),
// and the checks that warn before a secret travels over plain http.

import * as net from "node:net";

export interface TargetCheck {
  ok: boolean;
  reason?: string;
}

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.internal"
]);

// Parses an IPv6 literal (no brackets, no zone) into 8 groups of 16 bits. Returns undefined when malformed.
export function parseIPv6(addr: string): number[] | undefined {
  let a = addr.split("%")[0].toLowerCase();
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(a);
  if (v4) {
    const p = v4[1].split(".").map(Number);
    if (p.length !== 4 || p.some((n) => n > 255)) return undefined;
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    a = a.slice(0, a.length - v4[1].length) + "0:0";
  }
  const halves = a.split("::");
  if (halves.length > 2) return undefined;
  const parse = (s: string): number[] | undefined => {
    if (s === "") return [];
    const out: number[] = [];
    for (const g of s.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return undefined;
      out.push(parseInt(g, 16));
    }
    return out;
  };
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  if (!head || !rest) return undefined;
  let groups: number[];
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 1) return undefined;
    groups = [...head, ...new Array<number>(fill).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return undefined;
  if (tail.length) groups.splice(6, 2, tail[0], tail[1]);
  return groups;
}

// True for addresses that must not be reached unless the user explicitly allows it.
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "");
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    if (a === 169 && b === 254) return true; // link-local, includes 169.254.169.254 and 169.254.170.2
    return ip === "100.100.100.200" || ip === "192.0.0.192"; // Alibaba and Oracle metadata
  }
  if (net.isIPv6(ip)) {
    const g = parseIPv6(ip);
    if (!g) return true; // unparseable: refuse rather than guess
    if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if (g[0] === 0xfd00 && g[1] === 0x0ec2 && g[7] === 0x0254) return true; // AWS fd00:ec2::254
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible forms: judge the embedded IPv4 address.
    const mapped = g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0);
    if (mapped) return isBlockedAddress(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    return false;
  }
  return false;
}

export function checkTarget(rawUrl: string, allowMetadata: boolean): TargetCheck {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "The URL is not valid. Include the scheme, for example https://example.com/path." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    return { ok: false, reason: `Only http and https are supported (got ${u.protocol.replace(":", "")}).` };
  }
  if (allowMetadata) return { ok: true };
  const host = u.hostname
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "")
    .toLowerCase();
  if (METADATA_HOSTS.has(host) || isBlockedAddress(host)) {
    return {
      ok: false,
      reason: `Blocked: ${host} is a link-local or cloud metadata address. Enable "devtool.http.allowMetadataAddresses" only if you really need it.`
    };
  }
  return { ok: true };
}

export function isPlainHttp(rawUrl: string): boolean {
  return /^http:\/\//i.test(rawUrl.trim());
}

// Loopback and private hosts are common for local development, so the plain-http warning skips them.
export function isLocalHost(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return h === "localhost" || h.endsWith(".localhost") || h === "::1" || /^127\./.test(h);
  } catch {
    return false;
  }
}
