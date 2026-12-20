// Secret Guard: pure scanning functions. Every quantifier is bounded and text is scanned line by line,
// so a hostile 1 MB input cannot cause catastrophic backtracking. Findings never carry the full secret.
import { createHash } from "crypto";

export type Severity = "high" | "medium" | "low";

export interface Finding {
  rule: string;
  label: string;
  severity: Severity;
  file: string;
  /** 1-based line and column of the secret. */
  line: number;
  column: number;
  length: number;
  /** The secret with its middle hidden. Safe to show. */
  masked: string;
  /** First 8 hex characters of the SHA-256 of the secret, for the allowlist. */
  fingerprint: string;
  message: string;
}

export interface Allowlist {
  paths: string[];
  rules: string[];
  fingerprints: string[];
}

export const ALLOW_MARKER = "devtool:allow-secret";
export const MAX_LINE = 20_000;

interface Rule {
  id: string;
  label: string;
  severity: Severity;
  re: RegExp;
  validate?: (value: string) => boolean;
}

const PLACEHOLDER =
  /^(?:\$|<|\{|%|\[|\*+$|x+$|\.+$|-+$)|changeme|change_me|example|placeholder|your[_-]|process\.env|getenv|env\[|dummy|redacted|^(?:password|secret|token|null|none|true|false|undefined)$/i;

export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) || new Set(value).size <= 2;
}

export function entropy(s: string): number {
  if (!s) return 0;
  const counts = new Map<string, number>();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const looksLikeCode = (v: string) => /[([]/.test(v) || /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)+$/.test(v);

const RULES: Rule[] = [
  {
    id: "private-key",
    label: "Private key",
    severity: "high",
    re: /-----BEGIN (?:[A-Z]{2,10} ){0,3}PRIVATE KEY(?: BLOCK)?-----/g
  },
  {
    id: "github-token",
    label: "GitHub token",
    severity: "high",
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255})\b/g
  },
  { id: "gitlab-token", label: "GitLab token", severity: "high", re: /\bglpat-[A-Za-z0-9_-]{20,100}/g },
  { id: "slack-token", label: "Slack token", severity: "high", re: /\bxox[baprs]-[A-Za-z0-9-]{10,100}/g },
  { id: "aws-key", label: "AWS access key id", severity: "high", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: "google-key", label: "Google API key", severity: "high", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: "stripe-live", label: "Stripe live key", severity: "high", re: /\b[sr]k_live_[0-9a-zA-Z]{16,99}/g },
  { id: "stripe-test", label: "Stripe test key", severity: "medium", re: /\b[sr]k_test_[0-9a-zA-Z]{16,99}/g },
  { id: "atlassian-token", label: "Atlassian API token", severity: "high", re: /\bATATT[A-Za-z0-9_=-]{20,300}/g },
  {
    id: "jwt",
    label: "JSON Web Token",
    severity: "medium",
    re: /\beyJ[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{8,2000}\.[A-Za-z0-9_-]{5,2000}/g
  },
  {
    id: "connection-string",
    label: "Connection string with credentials",
    severity: "high",
    re: /\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:@/'"]{1,100}:([^\s@/'"]{3,100})@[\w.-]{1,255}/gi,
    validate: (v) => !isPlaceholder(v) && !/^\$|^\{/.test(v)
  },
  {
    id: "password-assignment",
    label: "Hard-coded password or secret",
    severity: "high",
    re: /(?:password|passwd|pwd|secret)["']?\s{0,5}[:=]\s{0,5}["']?([^\s"',;)]{8,200})/gi,
    validate: (v) => !isPlaceholder(v) && !looksLikeCode(v)
  },
  {
    id: "high-entropy",
    label: "High-entropy value near a key-like name",
    severity: "medium",
    re: /(?:key|token|secret|credential|auth|passw)[\w-]{0,20}["']?\s{0,5}[:=]\s{0,5}["']([A-Za-z0-9+/=_-]{20,200})["']/gi,
    validate: (v) => !isPlaceholder(v) && entropy(v) >= 3.5
  },
  {
    id: "pii-email",
    label: "Email address",
    severity: "low",
    re: /[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,5}/g,
    validate: (v) =>
      !/^(?:noreply|no-reply|example|user|test|you|name|email)@|@(?:example\.(?:com|org|net)|localhost|users\.noreply\.github\.com)$/i.test(
        v
      )
  },
  {
    id: "pii-phone",
    label: "Phone number",
    severity: "low",
    re: /(?<![\w.+-])(?:\+\d{1,3}(?:[ -]?\d{2,5}){2,4}|\(?\d{3}\)?[ -]\d{3}[ -]\d{4})(?![\w-])/g,
    validate: (v) => {
      const n = v.replace(/\D/g, "").length;
      return n >= 10 && n <= 15;
    }
  }
];

export const RULE_IDS: readonly string[] = RULES.map((r) => r.id);

export function mask(secret: string): string {
  if (secret.length <= 8) return `${secret.slice(0, 1)}${"*".repeat(Math.max(secret.length - 1, 3))}`;
  const head = secret.length >= 16 ? 4 : 2;
  return `${secret.slice(0, head)}${"*".repeat(6)}${secret.slice(-2)}`;
}

export const fingerprintOf = (secret: string): string => createHash("sha256").update(secret).digest("hex").slice(0, 8);

const SEVERITY_ORDER: Record<Severity, number> = { high: 3, medium: 2, low: 1 };

/** `*` stays inside a folder, `**` crosses folders, `?` is one character. Matching is on `/` separators. */
export function globToRegExp(glob: string): RegExp {
  let out = "";
  const g = glob.replace(/\\/g, "/").replace(/^\.\//, "");
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*") {
      if (g[i + 1] === "*") {
        i++;
        if (g[i + 1] === "/") {
          i++;
          out += "(?:.*/)?";
        } else out += ".*";
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

export function parseAllowlist(json: string): Allowlist {
  const raw = JSON.parse(json) as Record<string, unknown>;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return { paths: list(raw.paths), rules: list(raw.rules), fingerprints: list(raw.fingerprints) };
}

const EMPTY: Allowlist = { paths: [], rules: [], fingerprints: [] };

export function isAllowed(f: Pick<Finding, "file" | "rule" | "fingerprint">, allow: Allowlist): boolean {
  if (allow.rules.includes(f.rule) || allow.fingerprints.includes(f.fingerprint)) return true;
  const file = f.file.replace(/\\/g, "/");
  return allow.paths.some((p) => globToRegExp(p).test(file));
}

export interface ScanOptions {
  file?: string;
  allow?: Allowlist;
  /** Line number of the first line, for scanning a fragment. */
  firstLine?: number;
}

function scanLine(line: string, lineNo: number, file: string): Finding[] {
  const found: Finding[] = [];
  for (const rule of RULES) {
    for (const m of line.matchAll(rule.re)) {
      const value = m[1] ?? m[0];
      if (rule.validate && !rule.validate(value)) continue;
      const offset = m[1] !== undefined ? m[0].lastIndexOf(m[1]) : 0;
      const column = (m.index ?? 0) + Math.max(offset, 0);
      const masked = mask(value);
      const fingerprint = fingerprintOf(value);
      found.push({
        rule: rule.id,
        label: rule.label,
        severity: rule.severity,
        file,
        line: lineNo,
        column: column + 1,
        length: value.length,
        masked,
        fingerprint,
        message: `${rule.label}: ${masked} (fingerprint ${fingerprint}). Add "${ALLOW_MARKER}" on the line to allow it.`
      });
    }
  }
  // One finding per overlapping span: keep the most severe.
  found.sort((a, b) => a.column - b.column || SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]);
  const kept: Finding[] = [];
  for (const f of found) {
    const clash = kept.find((k) => f.column < k.column + k.length && k.column < f.column + f.length);
    if (!clash) kept.push(f);
    else if (SEVERITY_ORDER[f.severity] > SEVERITY_ORDER[clash.severity]) kept[kept.indexOf(clash)] = f;
  }
  return kept;
}

export function scanText(text: string, opts: ScanOptions = {}): Finding[] {
  const file = opts.file ?? "";
  const allow = opts.allow ?? EMPTY;
  const lines = text.split(/\r?\n/);
  const first = opts.firstLine ?? 1;
  const out: Finding[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > MAX_LINE || line.length < 6) continue;
    if (line.includes(ALLOW_MARKER) || (i > 0 && lines[i - 1].includes(ALLOW_MARKER))) continue;
    for (const f of scanLine(line, first + i, file)) if (!isAllowed(f, allow)) out.push(f);
  }
  return out;
}

/** Scans only the lines a unified diff adds, reporting new-file line numbers. */
export function scanDiff(diff: string, allow: Allowlist = EMPTY): Finding[] {
  const out: Finding[] = [];
  let file = "";
  let line = 0;
  let prevAdded = "";
  for (const raw of diff.split("\n")) {
    const l = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (l.startsWith("+++ ")) {
      file = l.startsWith("+++ b/") ? l.slice(6) : "";
      continue;
    }
    if (l.startsWith("--- ") || l.startsWith("diff ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (hunk) {
      line = Number(hunk[1]);
      prevAdded = "";
      continue;
    }
    if (!file) continue;
    if (l.startsWith("+")) {
      const text = l.slice(1);
      const marked = text.includes(ALLOW_MARKER) || prevAdded.includes(ALLOW_MARKER);
      if (!marked) out.push(...scanText(text, { file, allow, firstLine: line }));
      prevAdded = text;
      line++;
    } else if (l.startsWith(" ")) {
      prevAdded = "";
      line++;
    }
  }
  return out;
}

export const hasHigh = (findings: Finding[]): boolean => findings.some((f) => f.severity === "high");

/** A one-line summary that is safe to show in a message box. */
export function summarize(findings: Finding[]): string {
  const n = (s: Severity) => findings.filter((f) => f.severity === s).length;
  return `${n("high")} high, ${n("medium")} medium, ${n("low")} low`;
}
