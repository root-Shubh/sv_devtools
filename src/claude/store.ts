// The files in .claude: listing, creating, saving, turning off and on. The folders are parameters, so tests
// use temporary ones. Every path is resolved through symlinks and must stay inside its scope. No vscode imports.
import * as fs from "node:fs";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { checkMarkdown, isObject, Kind, parseJson, settingsError } from "./validate";
import { hasSecrets, Section, serverLines, summarize } from "./mask";

export type { Kind };
export type Scope = "project" | "user";
export const KINDS: Kind[] = ["skills", "agents", "commands"];

export interface Folders {
  /** The open folder, when there is one. */
  workspace?: string;
  /** The user's Claude folder: ~/.claude or CLAUDE_CONFIG_DIR. */
  userDir: string;
  /** Claude Code's own file, which holds user MCP servers. */
  userConfig: string;
}

export function claudeFolders(home: string, env: Record<string, string | undefined>, workspace?: string): Folders {
  const custom = env.CLAUDE_CONFIG_DIR?.trim();
  const userDir = custom ? path.resolve(custom) : path.join(home, ".claude");
  return { workspace, userDir, userConfig: path.join(custom ? userDir : home, ".claude.json") };
}

// Follows symlinks in the part of the path that exists. A link that leads nowhere is refused.
function realish(p: string): string {
  const full = path.resolve(p);
  try {
    fs.lstatSync(full);
  } catch {
    const parent = path.dirname(full);
    return parent === full ? full : path.join(realish(parent), path.basename(full));
  }
  return fs.realpathSync(full);
}

export function isInside(base: string, target: string): boolean {
  try {
    const rel = path.relative(realish(base), realish(target));
    return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/** The .claude folder of a scope, or undefined when it cannot be used. */
export function scopeDir(f: Folders, scope: Scope): string | undefined {
  if (scope === "user") return f.userDir;
  if (!f.workspace) return undefined;
  const dir = path.join(f.workspace, ".claude");
  // In the home folder the two scopes are one; a project link must not lead out of the project.
  if (path.resolve(dir) === path.resolve(f.userDir) || !isInside(f.workspace, dir)) return undefined;
  return dir;
}

function need(f: Folders, scope: Scope): string {
  const dir = scopeDir(f, scope);
  if (!dir) throw new Error("There is no .claude folder for this scope. Open a project folder first.");
  return dir;
}

function guard(base: string, target: string): string {
  if (!isInside(base, target) || path.resolve(base) === path.resolve(target)) {
    throw new Error("Refused: the path leads outside its .claude folder.");
  }
  return target;
}

const LIMIT = 1024 * 1024;
const OUTSIDE = "a link that leads outside the .claude folder, so it is not read";

function read(base: string, file: string): { text?: string; error?: string } {
  if (!isInside(base, file)) return { error: OUTSIDE };
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { error: "not a file" };
    if (stat.size > LIMIT) return { error: "larger than 1 MB" };
    return { text: fs.readFileSync(file, "utf8") };
  } catch (e) {
    return { error: `cannot be read (${(e as NodeJS.ErrnoException).code ?? "error"})` };
  }
}

export interface Item {
  id: string;
  scope: Scope;
  kind: Kind;
  /** Path below the kind folder, without .md, using "/". */
  rel: string;
  name: string;
  description: string;
  enabled: boolean;
  /** What is moved or deleted: the folder of a skill, the file of an agent or command. */
  path: string;
  /** The markdown file. */
  file: string;
  error?: string;
  /** False for a skill or command that says it is not to be typed. */
  invocable: boolean;
}

/** What can be typed after "/": the names of the enabled skills and commands. No file content is returned. */
export function slashNames(f: Folders): { name: string; kind: "skill" | "command"; scope: Scope }[] {
  const seen = new Set<string>();
  return scanItems(f).flatMap((i) => {
    if (!i.enabled || i.kind === "agents" || !i.invocable) return [];
    // Claude Code names a command after its path, with ":" for folders, and a skill after its own "name".
    const name = i.kind === "commands" ? i.rel.split("/").join(":") : i.name;
    if (!/^[\w.:-]{1,100}$/.test(name) || seen.has(name)) return [];
    seen.add(name);
    return [{ name, kind: i.kind === "skills" ? ("skill" as const) : ("command" as const), scope: i.scope }];
  });
}

const kindDir = (dir: string, kind: Kind, enabled: boolean) =>
  enabled ? path.join(dir, kind) : path.join(dir, "disabled", kind);

const list = (dir: string): fs.Dirent[] => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => !e.name.startsWith("."))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 500);
  } catch {
    return [];
  }
};

const isDir = (p: string) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};

function item(base: string, scope: Scope, kind: Kind, enabled: boolean, rel: string, target: string): Item {
  const file = kind === "skills" ? path.join(target, "SKILL.md") : target;
  const found =
    kind === "skills" && isInside(base, target) && !fs.existsSync(file)
      ? { error: "there is no SKILL.md in this folder" }
      : read(base, file);
  const md = found.text === undefined ? undefined : checkMarkdown(kind, found.text);
  const leaf = rel.split("/").pop() ?? rel;
  return {
    id: `${scope}:${kind}:${enabled ? "on" : "off"}:${rel}`,
    scope,
    kind,
    rel,
    name: md?.name ?? leaf,
    description: md?.description ?? "",
    enabled,
    path: target,
    file,
    error: found.error ?? md?.error,
    invocable: md?.invocable ?? true
  };
}

function markdownFiles(base: string, dir: string, prefix = "", depth = 0): [string, string][] {
  return list(dir).flatMap((e): [string, string][] => {
    const full = path.join(dir, e.name);
    if (isDir(full)) {
      return depth < 3 && isInside(base, full) ? markdownFiles(base, full, `${prefix}${e.name}/`, depth + 1) : [];
    }
    return e.name.endsWith(".md") ? [[prefix + e.name.slice(0, -3), full]] : [];
  });
}

export function scanItems(f: Folders): Item[] {
  const out: Item[] = [];
  for (const scope of ["project", "user"] as Scope[]) {
    const base = scopeDir(f, scope);
    if (!base) continue;
    for (const kind of KINDS) {
      for (const enabled of [true, false]) {
        const dir = kindDir(base, kind, enabled);
        if (kind === "skills") {
          for (const e of list(dir)) {
            const full = path.join(dir, e.name);
            // "synced" is reserved by Claude Code.
            if (e.name !== "synced" && (e.isSymbolicLink() || e.isDirectory())) {
              out.push(item(base, scope, kind, enabled, e.name, full));
            }
          }
        } else {
          for (const [rel, full] of markdownFiles(base, dir)) {
            out.push(item(base, scope, kind, enabled, rel, full));
          }
        }
      }
    }
  }
  return out;
}

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|synced|anthropic-skills)$/;

export function nameError(name: string): string | undefined {
  if (name.length > 64 || !NAME.test(name)) return "Use lower-case letters, digits and single hyphens (64 at most).";
  return RESERVED.test(name) ? "That name is reserved." : undefined;
}

export function template(kind: Kind, name: string, description: string): string {
  const d = JSON.stringify(description);
  if (kind === "skills") {
    return `---\nname: ${name}\ndescription: ${d}\n---\n\n# ${name}\n\n## Instructions\n\nSay what Claude should do when this skill applies.\n`;
  }
  if (kind === "agents") {
    return `---\nname: ${name}\ndescription: ${d}\ntools: Read, Grep, Glob\n---\n\nYou are ${name}. Say how this agent should work and what it should report.\n`;
  }
  return `---\ndescription: ${d}\nargument-hint: "[details]"\n---\n\nSay what Claude should do when you run /${name}.\n\n$ARGUMENTS\n`;
}

/** Writes a new skill, agent or command and returns its file. Nothing existing is overwritten. */
export function createItem(f: Folders, scope: Scope, kind: Kind, name: string, description: string): string {
  if (!KINDS.includes(kind)) throw new Error("Unknown kind.");
  const bad = nameError(name);
  if (bad) throw new Error(bad);
  const about = description.trim();
  if (!about || about.length > 1024) throw new Error("Write a description (1024 characters at most).");
  const base = need(f, scope);
  const leaf = kind === "skills" ? name : `${name}.md`;
  const target = guard(base, path.join(kindDir(base, kind, true), leaf));
  const off = guard(base, path.join(kindDir(base, kind, false), leaf));
  if (fs.existsSync(target) || fs.existsSync(off)) throw new Error(`"${name}" already exists.`);
  const file = kind === "skills" ? path.join(target, "SKILL.md") : target;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(guard(base, file), template(kind, name, about), { flag: "wx" });
  return file;
}

/** Turns an item off by moving it to .claude/disabled/<kind>, where Claude Code does not look, or back. */
export function setEnabled(f: Folders, it: Item, enabled: boolean): void {
  if (it.enabled === enabled) return;
  const base = need(f, it.scope);
  const from = guard(base, it.path);
  const to = guard(
    base,
    path.join(kindDir(base, it.kind, enabled), path.relative(kindDir(base, it.kind, it.enabled), from))
  );
  if (fs.existsSync(to)) throw new Error(`"${it.rel}" already exists on the other side. Rename one of them first.`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
}

/** The checked path to move to the trash. */
export function deletePath(f: Folders, it: Item): string {
  return guard(need(f, it.scope), it.path);
}

export const versionOf = (text: string) => createHash("sha256").update(text).digest("hex");

function write(base: string, file: string, text: string, version: string): void {
  guard(base, file);
  const now = read(base, file);
  if (now.text === undefined || versionOf(now.text) !== version) {
    throw new Error("The file changed since you opened it. Open it again.");
  }
  // Writing to the resolved file keeps a link a link.
  fs.writeFileSync(fs.realpathSync(file), text);
}

export function readItem(f: Folders, it: Item): string {
  const found = read(need(f, it.scope), it.file);
  if (found.text === undefined) throw new Error(found.error);
  return found.text;
}

/** Saves an edited item. An invalid file is left as it was. */
export function saveItem(f: Folders, it: Item, text: string, version: string): void {
  const error = checkMarkdown(it.kind, text).error;
  if (error) throw new Error(`Not saved: ${error}`);
  write(need(f, it.scope), it.file, text, version);
}

export interface SettingsFile {
  id: string;
  scope: Scope;
  label: string;
  path: string;
  exists: boolean;
  /** Claude Code's own file is only read. */
  readOnly: boolean;
  /** Safe to show as text in the page: it holds nothing that looks secret. */
  editable: boolean;
  sections: Section[];
  error?: string;
}

interface Spec {
  id: string;
  scope: Scope;
  label: string;
  base: string;
  file: string;
  type: "settings" | "mcp" | "config";
}

function specs(f: Folders): Spec[] {
  const out: Spec[] = [];
  const project = scopeDir(f, "project");
  const add = (scope: Scope, label: string, base: string, file: string, type: Spec["type"] = "settings") =>
    out.push({ id: `${scope}:${label}`, scope, label, base, file, type });
  if (project && f.workspace) {
    for (const n of ["settings.json", "settings.local.json"]) add("project", n, project, path.join(project, n));
    add("project", ".mcp.json", f.workspace, path.join(f.workspace, ".mcp.json"), "mcp");
  }
  add("user", "settings.json", f.userDir, path.join(f.userDir, "settings.json"));
  const local = path.join(f.userDir, "settings.local.json");
  if (fs.existsSync(local)) add("user", "settings.local.json", f.userDir, local);
  add("user", ".claude.json", path.dirname(f.userConfig), f.userConfig, "config");
  return out;
}

const samePath = (a: string, b: string) => {
  const norm = (p: string) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
  return norm(a) === norm(b);
};

// Only the MCP servers are taken from Claude Code's own file; the rest of it is account and history data.
function configSections(value: unknown, workspace?: string): Section[] {
  if (!isObject(value)) return [];
  const projects = isObject(value.projects) ? value.projects : {};
  const here = workspace && Object.entries(projects).find(([p]) => samePath(p, workspace))?.[1];
  return [
    { title: "MCP servers (all projects)", lines: serverLines(value.mcpServers) },
    { title: "MCP servers (this project, only you)", lines: serverLines(isObject(here) ? here.mcpServers : undefined) }
  ].filter((s) => s.lines.length);
}

export function scanSettings(f: Folders): SettingsFile[] {
  return specs(f).map((s) => {
    const exists = fs.existsSync(s.file) || isLink(s.file);
    const out: SettingsFile = {
      id: s.id,
      scope: s.scope,
      label: s.label,
      path: s.file,
      exists,
      readOnly: s.type === "config",
      editable: false,
      sections: []
    };
    if (!exists) return out;
    // Claude Code's own file grows large with history, so it has no size limit here.
    let found: { text?: string; error?: string };
    if (s.type === "config") {
      try {
        found = { text: fs.readFileSync(s.file, "utf8") };
      } catch {
        found = { error: "cannot be read" };
      }
    } else found = read(s.base, s.file);
    if (found.text === undefined) return { ...out, error: found.error };
    const parsed = parseJson(found.text);
    if (parsed.error) return { ...out, error: parsed.error };
    if (s.type === "config") return { ...out, sections: configSections(parsed.value, f.workspace) };
    return {
      ...out,
      sections: summarize(parsed.value),
      error: settingsError(parsed.value, s.type === "mcp"),
      editable: !hasSecrets(parsed.value, found.text)
    };
  });
}

const isLink = (p: string) => {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
};

function spec(f: Folders, id: string): Spec {
  const found = specs(f).find((s) => s.id === id);
  if (!found || found.type === "config") throw new Error("That file cannot be changed here.");
  guard(found.base, found.file);
  return found;
}

export function createSettings(f: Folders, id: string): string {
  const s = spec(f, id);
  const empty = s.type === "mcp" ? { mcpServers: {} } : { permissions: { allow: [], ask: [], deny: [] } };
  fs.mkdirSync(path.dirname(s.file), { recursive: true });
  fs.writeFileSync(s.file, JSON.stringify(empty, null, 2) + "\n", { flag: "wx" });
  return s.file;
}

export function readSettings(f: Folders, id: string): string {
  const s = spec(f, id);
  const found = read(s.base, s.file);
  if (found.text === undefined) throw new Error(found.error);
  const parsed = parseJson(found.text);
  if (parsed.error || hasSecrets(parsed.value, found.text)) {
    throw new Error("Open this file in the editor: it is invalid or holds secret values.");
  }
  return found.text;
}

export function saveSettings(f: Folders, id: string, text: string, version: string): void {
  const s = spec(f, id);
  const parsed = parseJson(text);
  const error = parsed.error ?? settingsError(parsed.value, s.type === "mcp");
  if (error) throw new Error(`Not saved: ${error}`);
  write(s.base, s.file, text, version);
}

export function deleteSettingsPath(f: Folders, id: string): string {
  return spec(f, id).file;
}
