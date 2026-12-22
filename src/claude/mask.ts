// Turns settings and MCP configuration into the short lines the page shows, with secret values masked.
// Best effort for secrets written inside commands: env and header values are never shown at all.
// No vscode imports.
import { redact } from "../ai/redact";
import { isObject } from "./validate";

export const MASK = "••••";

const WORD = "(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|[_-]key|auth(?!or)|cookie|credential)";
const RULES: [RegExp, string][] = [
  // A header passed to a command: keep its name only.
  [/((?:-H|--header)(?:\s+|=)(["'])[^"':]+:\s*)(?:(?!\2).)+/g, `$1${MASK}`],
  [/((?:-H|--header)(?:\s+|=)[\w-]+:\s*)(?!["'•])(?:(?:bearer|basic|token)\s+)?[^\s"']+/gi, `$1${MASK}`],
  [new RegExp(`(--?[\\w-]*(?:${WORD}|key)[\\w-]*(?:=|\\s+))(?![-•])(["']?)[^\\s"']+`, "gi"), `$1$2${MASK}`],
  [/((?:^|\s)(?:-u|--user)(?:\s+|=)["']?)[^\s"':]+:[^\s"']+/g, `$1${MASK}`],
  [
    new RegExp(
      `([\\w-]*${WORD}[\\w-]*["']?\\s*[:=]\\s*["']?)(?![•*])(?:(?:bearer|basic|token)\\s+)?[^\\s"',;&]+`,
      "gi"
    ),
    `$1${MASK}`
  ],
  [/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`],
  [/(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s"'@]+@/gi, `$1${MASK}@`],
  [/([?&][^=&\s"'#]+=)[^&\s"'#]+/g, `$1${MASK}`]
];

export function maskText(text: string): string {
  return RULES.reduce((out, [pattern, to]) => out.replace(pattern, to), redact(text));
}

/** True when a settings file holds something that must not be sent to the page as raw text. */
export function hasSecrets(value: unknown, raw: string): boolean {
  if (maskText(raw) !== raw) return true;
  const walk = (v: unknown, key: string): boolean => {
    if (/^(env|headers)$/i.test(key)) return !isObject(v) || Object.keys(v).length > 0;
    if (typeof v === "string") return v !== "" && new RegExp(WORD, "i").test(key) && key !== "apiKeyHelper";
    if (Array.isArray(v)) return v.some((x) => walk(x, ""));
    return isObject(v) && Object.entries(v).some(([k, x]) => walk(x, k));
  };
  return walk(value, "");
}

export interface Section {
  title: string;
  lines: string[];
}

const keys = (v: unknown) => (isObject(v) ? Object.keys(v) : []);
const text = (v: unknown) => (typeof v === "string" ? v : "");

function serverLine(name: string, server: unknown): string {
  const s = isObject(server) ? server : {};
  const args = Array.isArray(s.args) ? s.args.map(String) : [];
  // The value after a header flag is a header even without quotes around it.
  const safe = args.map((a, i) => (/^(-H|--header)$/.test(args[i - 1] ?? "") ? a.replace(/:.*$/s, `: ${MASK}`) : a));
  const target = text(s.url) || [text(s.command), ...safe].join(" ");
  const hidden = (label: string, v: unknown) =>
    keys(v).length
      ? ` · ${label}: ${keys(v)
          .map((k) => `${k}=${MASK}`)
          .join(", ")}`
      : "";
  return `${name} (${text(s.type) || "stdio"}) ${maskText(target)}${hidden("env", s.env)}${hidden("headers", s.headers)}`;
}

export const serverLines = (servers: unknown): string[] =>
  isObject(servers) ? Object.entries(servers).map(([name, s]) => serverLine(name, s)) : [];

export function summarize(value: unknown): Section[] {
  if (!isObject(value)) return [];
  const out: Section[] = [];
  const add = (title: string, lines: string[]) => {
    if (lines.length) out.push({ title, lines });
  };
  const permissions = isObject(value.permissions) ? value.permissions : {};
  add(
    "Permissions",
    ["allow", "ask", "deny"].flatMap((k) =>
      (Array.isArray(permissions[k]) ? (permissions[k] as unknown[]) : []).map((r) => `${k}: ${maskText(String(r))}`)
    )
  );
  const hooks: string[] = [];
  for (const [event, groups] of Object.entries(isObject(value.hooks) ? value.hooks : {})) {
    for (const group of Array.isArray(groups) ? groups : []) {
      if (!isObject(group) || !Array.isArray(group.hooks)) continue;
      for (const h of group.hooks) {
        if (!isObject(h)) continue;
        const what = text(h.command) || text(h.url) || text(h.prompt) || `${text(h.server)} ${text(h.tool)}`;
        const matcher = text(group.matcher) ? ` [${text(group.matcher)}]` : "";
        hooks.push(`${event}${matcher} ${text(h.type)}: ${maskText(what).slice(0, 300)}`);
      }
    }
  }
  add("Hooks", hooks);
  add("MCP servers", serverLines(value.mcpServers));
  add(
    "Environment",
    keys(value.env).map((k) => `${k}=${MASK}`)
  );
  const shown = ["permissions", "hooks", "mcpServers", "env", "$schema"];
  add(
    "Other keys",
    keys(value).filter((k) => !shown.includes(k))
  );
  return out;
}
