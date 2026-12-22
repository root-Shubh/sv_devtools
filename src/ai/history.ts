// Reads the sessions Claude Code keeps in <claude folder>/projects/<folder name>/<session id>.jsonl.
// Read only: nothing here ever writes, renames or deletes. The format is Claude Code's own and may change,
// so anything unexpected is skipped. Nothing here needs VS Code.
import { createReadStream, promises as fs, statSync } from "fs";
import * as path from "path";
import { AgentEvent, claudeEvents } from "./events";
import { aborted } from "./runCli";
import { isSessionId } from "./session";

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface SessionFile {
  id: string;
  file: string;
  modified: number;
  size: number;
}

export interface SessionRow {
  id: string;
  file: string;
  title: string;
  modified: number;
  /** Messages from the person plus replies with text. */
  count: number;
  /** The folder the session was started in. */
  cwd?: string;
  /** For a search: the text around a match. */
  snippet?: string;
}

/** One entry of a conversation as it is drawn: what the person typed, or what the agent did. */
export type HistoryItem = { user: string } | { event: AgentEvent };

export interface Transcript {
  title: string;
  cwd?: string;
  items: HistoryItem[];
}

export interface ListOptions {
  /** Only sessions started in or below one of these folders. Undefined lists every project. */
  folders?: string[];
  /** Every word must appear somewhere in the session. */
  query?: string;
  signal?: AbortSignal;
  /** Stop after this many matches. */
  limit?: number;
  onRow: (row: SessionRow) => void;
  /** Called after each file has been looked at. */
  onProgress?: (looked: number, total: number) => void;
}

/**
 * The Claude Code folder: the one chosen in Settings, else CLAUDE_CONFIG_DIR, else ~/.claude. A chosen folder may
 * also be its `projects` folder, or the home folder that holds `.claude`.
 */
export function resolveClaudeFolder(
  chosen: string | undefined,
  env: Record<string, string | undefined>,
  home: string
): string {
  if (!chosen?.trim()) return path.resolve(env.CLAUDE_CONFIG_DIR?.trim() || path.join(home, ".claude"));
  const folder = path.resolve(chosen.trim());
  if (hasFolder(path.join(folder, "projects"))) return folder;
  if (path.basename(folder).toLowerCase() === "projects") return path.dirname(folder);
  const inside = path.join(folder, ".claude");
  return hasFolder(path.join(inside, "projects")) ? inside : folder;
}

function hasFolder(folder: string): boolean {
  try {
    return statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

export const isDirectory = (folder: string): Promise<boolean> =>
  fs.stat(folder).then(
    (s) => s.isDirectory(),
    () => false
  );

// Windows paths ignore case, and Claude Code records the drive letter as the shell gave it.
const comparable = (p: string) => {
  const full = path.resolve(p);
  return process.platform === "win32" ? full.toLowerCase() : full;
};
export const samePath = (a: string, b: string): boolean => comparable(a) === comparable(b);
export function isWithin(folder: string, root: string): boolean {
  const rel = path.relative(comparable(root), comparable(folder));
  return !rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel);
}

/** How Claude Code names the project folder of a working folder. Very long names are cut and given a suffix. */
export const projectDirName = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, "-");
const NAME_LIMIT = 200;

function mayHold(dirName: string, folders: string[]): boolean {
  const name = dirName.toLowerCase();
  return folders.some((f) => {
    const wanted = projectDirName(path.resolve(f)).toLowerCase();
    if (wanted.length > NAME_LIMIT) return name.startsWith(wanted.slice(0, NAME_LIMIT));
    return name === wanted || name.startsWith(wanted.endsWith("-") ? wanted : `${wanted}-`);
  });
}

/** Every session file, newest first. With folders, only the projects that can belong to them. */
export async function sessionFiles(claudeFolder: string, folders?: string[]): Promise<SessionFile[]> {
  const root = path.join(claudeFolder, "projects");
  const found = new Map<string, SessionFile>();
  const dirs = await fs.readdir(root).catch(() => [] as string[]);
  for (const dir of dirs) {
    if (folders && !mayHold(dir, folders)) continue;
    const names = await fs.readdir(path.join(root, dir)).catch(() => [] as string[]);
    await Promise.all(
      names.map(async (name) => {
        const id = name.endsWith(".jsonl") ? name.slice(0, -6) : "";
        if (!isSessionId(id)) return;
        const file = path.join(root, dir, name);
        const stat = await fs.stat(file).catch(() => undefined);
        if (!stat?.isFile()) return;
        const other = found.get(id);
        // The same session copied to two projects is listed once.
        if (!other || other.modified < stat.mtimeMs)
          found.set(id, { id, file, modified: stat.mtimeMs, size: stat.size });
      })
    );
  }
  return [...found.values()].sort((a, b) => b.modified - a.modified);
}

/** The file of one session, or undefined. */
export async function findSession(claudeFolder: string, id: string): Promise<SessionFile | undefined> {
  if (!isSessionId(id)) return undefined;
  const root = path.join(claudeFolder, "projects");
  let best: SessionFile | undefined;
  for (const dir of await fs.readdir(root).catch(() => [] as string[])) {
    const file = path.join(root, dir, `${id}.jsonl`);
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat?.isFile() && (!best || best.modified < stat.mtimeMs))
      best = { id, file, modified: stat.mtimeMs, size: stat.size };
  }
  return best;
}

/**
 * The session that carried this one on under another id since `since`, if this one was left as it was: the newest
 * file beside it that was written since then and holds its last message.
 */
export async function continuedIn(session: SessionFile, since: number): Promise<SessionFile | undefined> {
  if (session.modified >= since) return undefined;
  const dir = path.dirname(session.file);
  const later: SessionFile[] = [];
  for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
    const id = name.endsWith(".jsonl") ? name.slice(0, -6) : "";
    if (!isSessionId(id) || id === session.id) continue;
    const file = path.join(dir, name);
    const stat = await fs.stat(file).catch(() => undefined);
    if (stat?.isFile() && stat.mtimeMs >= since) later.push({ id, file, modified: stat.mtimeMs, size: stat.size });
  }
  if (!later.length) return undefined;
  let last = "";
  await eachRecord(session.file, undefined, (record) => {
    if ((record.type === "user" || record.type === "assistant") && typeof record.uuid === "string") last = record.uuid;
  });
  if (!last) return undefined;
  for (const candidate of later.sort((a, b) => b.modified - a.modified)) {
    let holds = false;
    await eachRecord(candidate.file, undefined, (record) => void (holds ||= record.uuid === last));
    if (holds) return candidate;
  }
  return undefined;
}

// Only these lines are parsed. The rest (attachments, request logs) is most of a file.
const WANTED = /"type":"(user|assistant|summary|ai-title|custom-title)"/;

/** Calls `each` with every record of a session, reading a piece at a time. Damaged lines are skipped. */
async function eachRecord(file: string, signal: AbortSignal | undefined, each: (record: any) => void): Promise<void> {
  const seen = new Set<string>();
  const line = (text: string) => {
    if (!WANTED.test(text)) return;
    let record: any;
    try {
      record = JSON.parse(text);
    } catch {
      return;
    }
    if (!record || typeof record !== "object") return;
    if (typeof record.uuid === "string") {
      if (seen.has(record.uuid)) return;
      seen.add(record.uuid);
    }
    each(record);
  };
  let parts: string[] = [];
  for await (const chunk of createReadStream(file, { encoding: "utf8", highWaterMark: 1 << 19 })) {
    if (signal?.aborted) throw aborted();
    const text = chunk as string;
    let start = 0;
    for (let end = text.indexOf("\n"); end >= 0; end = text.indexOf("\n", start)) {
      parts.push(text.slice(start, end));
      line(parts.join(""));
      parts = [];
      start = end + 1;
    }
    parts.push(text.slice(start));
  }
  line(parts.join(""));
}

// Text that Claude Code or an editor puts into a user message, which the person did not type.
const INSERTED =
  /<(system-reminder|local-command-caveat|local-command-stdout|local-command-stderr|bash-stdout|bash-stderr|task-notification|ide_opened_file|ide_selection|ide_diagnostics)>[\s\S]*?<\/\1>/g;

interface Said {
  text: string;
  /** A slash or shell command, which makes a poor title. */
  command: boolean;
}

/** What the person typed, or undefined for a record that is not their message. */
function userSaid(record: any): Said | undefined {
  if (record.type !== "user" || record.isSidechain || record.isMeta) return undefined;
  if (record.isCompactSummary || record.isVisibleInTranscriptOnly) return undefined;
  const content = record.message?.content;
  const raw: string =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter((b) => b?.type === "text")
            .map((b) => String(b.text ?? ""))
            .join("\n")
        : "";
  let text = raw.replace(INSERTED, "").trim();
  if (!text || text.startsWith("[Request interrupted by user")) return undefined;
  const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(text)?.[1].trim();
  if (name) {
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(text)?.[1].trim() ?? "";
    return { text: `${name.startsWith("/") ? name : `/${name}`} ${args}`.trim(), command: true };
  }
  const shell = /^<bash-input>([\s\S]*?)<\/bash-input>$/.exec(text)?.[1];
  if (shell !== undefined) return { text: `! ${shell.trim()}`, command: true };
  text = text.replace(/<\/?command-message>/g, "").trim();
  return text ? { text, command: text.startsWith("/") && !text.includes("\n") } : undefined;
}

const replyText = (record: any): string =>
  record.type === "assistant" && !record.isSidechain && Array.isArray(record.message?.content)
    ? record.message.content
        .filter((b: any) => b?.type === "text")
        .map((b: any) => String(b.text ?? ""))
        .join("\n")
        .trim()
    : "";

const oneLine = (text: string, length: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > length ? `${flat.slice(0, length - 1)}…` : flat;
};

// Collects what a title and a working folder are made from.
class Heading {
  private custom = "";
  private summary = "";
  private first = "";
  private command = "";
  private folder: string | undefined;
  private matched = false;

  constructor(private readonly dirName: string) {}

  add(record: any, said: Said | undefined): void {
    if (record.type === "custom-title") this.custom = String(record.customTitle ?? "") || this.custom;
    else if (record.type === "ai-title") this.summary = String(record.aiTitle ?? "") || this.summary;
    else if (record.type === "summary") this.summary = String(record.summary ?? "") || this.summary;
    if (said) {
      if (said.command) this.command ||= said.text;
      else this.first ||= said.text;
    }
    // The folder changes when the agent moves around. The one the project is named after is where it started.
    if (!this.matched && typeof record.cwd === "string" && record.cwd) {
      this.matched = projectDirName(record.cwd).toLowerCase() === this.dirName.toLowerCase();
      if (this.matched || !this.folder) this.folder = record.cwd;
    }
  }

  get title(): string {
    return oneLine(this.custom || this.summary || this.first || this.command, 90) || "(no title)";
  }
  get cwd(): string | undefined {
    return this.folder;
  }
}

interface Entry {
  modified: number;
  size: number;
  title: string;
  cwd?: string;
  count: number;
  /** Message texts, kept for searching while there is room. */
  texts?: string[];
}

/** Lists and searches sessions. What was read is remembered until the file changes. */
export class SessionStore {
  private readonly cache = new Map<string, Entry>();
  private held = 0;
  /** How many files have been read, for tests. */
  reads = 0;

  constructor(private readonly textBudget = 40_000_000) {}

  private async entry(file: SessionFile, needText: boolean, signal?: AbortSignal): Promise<Entry> {
    const known = this.cache.get(file.file);
    const current = known && known.modified === file.modified && known.size === file.size;
    if (current && (!needText || known.texts)) return known;
    const heading = new Heading(path.basename(path.dirname(file.file)));
    const texts: string[] = [];
    const replies = new Set<string>();
    let typed = 0;
    this.reads++;
    await eachRecord(file.file, signal, (record) => {
      const said = userSaid(record);
      heading.add(record, said);
      if (said) {
        typed++;
        texts.push(said.text);
      }
      const reply = replyText(record);
      if (reply) {
        replies.add(String(record.message.id ?? record.uuid));
        texts.push(reply);
      }
    });
    const entry: Entry = {
      modified: file.modified,
      size: file.size,
      title: heading.title,
      cwd: heading.cwd,
      count: typed + replies.size
    };
    this.keep(file.file, entry, texts);
    return { ...entry, texts };
  }

  private keep(file: string, entry: Entry, texts: string[]): void {
    this.held -= length(this.cache.get(file)?.texts);
    const size = length(texts);
    if (this.held + size <= this.textBudget) {
      entry.texts = texts;
      this.held += size;
    }
    this.cache.set(file, entry);
  }

  /** Reports the sessions that match, newest first. Returns true if it stopped at the limit. */
  async list(claudeFolder: string, options: ListOptions): Promise<boolean> {
    const words = (options.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const files = await sessionFiles(claudeFolder, options.folders);
    let found = 0;
    for (const [index, file] of files.entries()) {
      if (options.signal?.aborted) throw aborted();
      let entry: Entry;
      try {
        entry = await this.entry(file, words.length > 0, options.signal);
      } catch (err) {
        if (options.signal?.aborted) throw err;
        continue; // removed or locked while the list was being made
      }
      options.onProgress?.(index + 1, files.length);
      if (!entry.count) continue; // nothing was said in it
      const { folders } = options;
      if (folders && !(entry.cwd && folders.some((f) => isWithin(entry.cwd!, f)))) continue;
      const snippet = words.length ? match([entry.title, ...(entry.texts ?? [])], words) : "";
      if (snippet === undefined) continue;
      options.onRow({
        id: file.id,
        file: file.file,
        title: entry.title,
        modified: file.modified,
        count: entry.count,
        cwd: entry.cwd,
        snippet: snippet || undefined
      });
      if (++found >= (options.limit ?? Infinity)) return true;
    }
    return false;
  }
}

const length = (texts: string[] | undefined) => texts?.reduce((sum, t) => sum + t.length, 0) ?? 0;

/** The text around a match when every word appears somewhere, else undefined. */
function match(texts: string[], words: string[]): string | undefined {
  const missing = new Set(words);
  let best = { text: "", at: 0, hits: 0 };
  for (const text of texts) {
    const lower = text.toLowerCase();
    let hits = 0;
    let at = -1;
    for (const word of words) {
      const index = lower.indexOf(word);
      if (index < 0) continue;
      hits++;
      missing.delete(word);
      if (at < 0) at = index;
    }
    if (hits > best.hits) best = { text, at, hits };
    if (!missing.size && best.hits === words.length) break;
  }
  if (missing.size) return undefined;
  const from = Math.max(0, best.at - 40);
  const to = best.at + 100;
  const around = best.text.slice(from, to).replace(/\s+/g, " ").trim();
  return `${from ? "…" : ""}${around}${to < best.text.length ? "…" : ""}`;
}

const MAX_TEXT = 100_000;

/** A whole conversation as it is drawn. The caller shows the latest part first. */
export async function loadTranscript(file: string, signal?: AbortSignal): Promise<Transcript> {
  const heading = new Heading(path.basename(path.dirname(file)));
  const items: HistoryItem[] = [];
  await eachRecord(file, signal, (record) => {
    const said = userSaid(record);
    heading.add(record, said);
    if (said) items.push({ user: said.text.slice(0, MAX_TEXT) });
    if (record.isSidechain || (record.type !== "assistant" && record.type !== "user")) return;
    // Tool steps and replies are drawn the same way as when they arrived.
    if (!said) for (const event of claudeEvents(record)) items.push({ event });
  });
  return { title: heading.title, cwd: heading.cwd, items };
}
