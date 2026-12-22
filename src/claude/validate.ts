// Checks Claude Code files before they are listed or saved. Messages name lines and fields only, never file
// content, because settings files hold secrets. No vscode imports.

export type Kind = "skills" | "agents" | "commands";

export interface Markdown {
  name?: string;
  description: string;
  error?: string;
  /** False when the frontmatter says user-invocable: false. */
  invocable?: boolean;
}

// A frontmatter check, not a YAML parser: it reports only what YAML certainly rejects, so that a valid file
// is never called invalid. Nested values are not looked into.
function frontmatterError(lines: string[], fields: Map<string, string>): string | undefined {
  let key = "";
  let block = false; // inside | or > text
  let open = ""; // a quote or bracket that continues on later lines
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const at = `frontmatter line ${i + 2}`;
    if (open) {
      if (closes(line, open)) open = "";
      continue;
    }
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) {
      if (!key) return `${at}: unexpected indentation`;
      if (!block && /^ *\t/.test(line) && /^\s*[\w-]+:(\s|$)/.test(line)) return `${at}: tabs cannot indent YAML`;
      if (!fields.get(key) || block) fields.set(key, `${fields.get(key) ?? ""} ${line.trim()}`.trim());
      continue;
    }
    if (/^-(\s|$)/.test(line) && key && !fields.get(key)) continue; // a list under the last key
    const m = /^([^\s:#"'[{][^:]*|"[^"]*"|'[^']*'):(?:\s+(.*))?$/.exec(line);
    if (!m) return `${at}: expected "field: value"`;
    key = m[1].replace(/^["']|["']$/g, "").trim();
    if (fields.has(key)) return `${at}: the field "${key}" appears twice`;
    let value = (m[2] ?? "").trim();
    block = /^[|>][-+0-9]*(\s+#.*)?$/.test(value);
    if (block || value.startsWith("#")) value = "";
    const first = value[0];
    if (first === '"' || first === "'") {
      const rest = value.slice(1);
      const end = (first === '"' ? /^(?:\\.|[^"\\])*"/ : /^(?:''|[^'])*'/).exec(rest);
      if (!end) open = first;
      else if (!/^\s*(#.*)?$/.test(rest.slice(end[0].length))) return `${at}: text after the closing quote`;
      value = end ? rest.slice(0, end[0].length - 1) : rest;
      if (first === '"') value = value.replace(/\\(["\\])/g, "$1").replace(/\\n/g, " ");
      else value = value.replace(/''/g, "'");
    } else if (first === "[" || first === "{") {
      if (!closes(value.slice(1), first)) open = first;
    } else if (first && /[@`%*&!]/.test(first) && !/^[&!]\S+\s/.test(value)) {
      return `${at}: a value cannot start with ${first} unless it is in quotes`;
    } else if (/:(\s|$)/.test(value.replace(/\s#.*$/, ""))) {
      return `${at}: put the value in quotes, it contains ": "`;
    }
    fields.set(key, value);
  }
  return open ? "frontmatter: a quote or bracket is never closed" : undefined;
}

function closes(text: string, open: string): boolean {
  if (open === '"') return /(^|[^\\])(\\\\)*"\s*(#.*)?$/.test(text);
  if (open === "'") return /'\s*(#.*)?$/.test(text);
  return (open === "[" ? /\]\s*(#.*)?$/ : /\}\s*(#.*)?$/).test(text);
}

export function checkMarkdown(kind: Kind, text: string): Markdown {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const fields = new Map<string, string>();
  let body = lines;
  let error: string | undefined;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === "---");
    if (end < 0) error = "the frontmatter is not closed with ---";
    else {
      error = frontmatterError(lines.slice(1, end), fields);
      body = lines.slice(end + 1);
    }
  } else if (lines.find((l) => l.trim())?.trimEnd() === "---") {
    error = "the frontmatter must start on the first line";
  } else if (kind === "agents") {
    error = "agents need frontmatter with name and description";
  }
  const name = fields.get("name") || undefined;
  const description = fields.get("description") || (body.find((l) => l.trim()) ?? "").replace(/^#+\s*/, "").trim();
  if (!error && name && /[<>\p{Cc}\p{Cf}]/u.test(name)) error = "name contains characters Claude Code refuses";
  if (!error && kind === "agents") {
    if (!name) error = 'agents need a "name" field';
    else if (!fields.get("description")) error = 'agents need a "description" field';
    else if (name.length > 256 || name.includes(":") || name.startsWith("-"))
      error = 'an agent name cannot contain ":", start with "-" or exceed 256 characters';
  }
  const invocable = !/^false(\s|$)/i.test(fields.get("user-invocable") ?? "");
  return { name, description: description.slice(0, 400), error, ...(invocable ? {} : { invocable }) };
}

// Where strict JSON first goes wrong. JSON.parse messages quote the file, which may quote a secret.
function jsonErrorAt(s: string): number {
  let i = 0;
  const space = () => {
    while (/[ \t\r\n]/.test(s[i] ?? "")) i++;
  };
  const token = (re: RegExp) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (m) i = re.lastIndex;
    return !!m;
  };
  const string = () => token(/"(?:[^"\\\p{Cc}]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/uy);
  const value = (depth: number): boolean => {
    space();
    const open = s[i];
    if (open !== "{" && open !== "[") {
      return open === '"' ? string() : token(/-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?|true|false|null/y);
    }
    if (depth > 100) return false;
    const close = open === "{" ? "}" : "]";
    i++;
    space();
    if (s[i] === close) return ++i > 0;
    for (;;) {
      if (open === "{") {
        space();
        if (!string()) return false;
        space();
        if (s[i] !== ":") return false;
        i++;
      }
      if (!value(depth + 1)) return false;
      space();
      if (s[i] === close) return ++i > 0;
      if (s[i] !== ",") return false;
      i++;
    }
  };
  if (value(0)) space();
  return i;
}

export function parseJson(text: string): { value?: unknown; error?: string } {
  const source = text.replace(/^\uFEFF/, "");
  try {
    return { value: JSON.parse(source) as unknown };
  } catch {
    const before = source.slice(0, jsonErrorAt(source)).split("\n");
    return {
      error: `not valid JSON at line ${before.length}, column ${before[before.length - 1].length + 1} (comments and trailing commas are not allowed)`
    };
  }
}

export const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const HANDLER_NEEDS: Record<string, string[]> = {
  command: ["command"],
  http: ["url"],
  mcp_tool: ["server", "tool"],
  prompt: ["prompt"],
  agent: ["prompt"]
};
const SERVER_TYPES = ["stdio", "http", "streamable-http", "sse", "ws", "sdk"];

function hooksError(hooks: unknown): string | undefined {
  if (!isObject(hooks)) return '"hooks" must be an object';
  for (const [event, groups] of Object.entries(hooks)) {
    if (!Array.isArray(groups)) return `hooks.${event} must be a list`;
    for (const group of groups) {
      if (!isObject(group) || !Array.isArray(group.hooks)) return `hooks.${event}: each entry needs a "hooks" list`;
      for (const h of group.hooks) {
        if (!isObject(h) || typeof h.type !== "string") return `hooks.${event}: each hook needs a "type"`;
        const missing = (HANDLER_NEEDS[h.type] ?? []).find((k) => typeof h[k] !== "string");
        if (missing) return `hooks.${event}: a ${h.type} hook needs "${missing}"`;
      }
    }
  }
  return undefined;
}

function serversError(servers: unknown): string | undefined {
  if (!isObject(servers)) return '"mcpServers" must be an object';
  for (const [name, s] of Object.entries(servers)) {
    if (!isObject(s)) return `mcpServers.${name} must be an object`;
    const type = s.type ?? "stdio";
    if (typeof type !== "string" || !SERVER_TYPES.includes(type)) return `mcpServers.${name}: unknown "type"`;
    const needed = type === "stdio" ? "command" : type === "sdk" ? undefined : "url";
    if (needed && typeof s[needed] !== "string") return `mcpServers.${name} needs "${needed}" (type ${type})`;
  }
  return undefined;
}

/** Checks a parsed settings file, or with `mcp` a .mcp.json file. */
export function settingsError(value: unknown, mcp = false): string | undefined {
  if (!isObject(value)) return "the file must hold a JSON object";
  if (mcp) return serversError(value.mcpServers);
  const { permissions, hooks, env } = value;
  if (permissions !== undefined) {
    if (!isObject(permissions)) return '"permissions" must be an object';
    for (const key of ["allow", "ask", "deny"]) {
      const list = permissions[key];
      if (list !== undefined && !(Array.isArray(list) && list.every((r) => typeof r === "string")))
        return `permissions.${key} must be a list of rules`;
    }
  }
  if (env !== undefined && !(isObject(env) && Object.values(env).every((v) => typeof v === "string")))
    return '"env" must be an object of text values';
  return hooks === undefined ? undefined : hooksError(hooks);
}
