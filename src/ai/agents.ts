// Command lines for the installed coding CLIs. Pure, so it can be tested without VS Code.
export type CliId = "claude" | "codex" | "copilot";
export type BuiltinId = CliId | "api";
// A built-in id, or the id of an agent the person defined in Settings (see parseCustomAgents).
export type AgentId = string;

export const AGENT_LABELS: Record<BuiltinId, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  copilot: "Copilot CLI",
  api: "API model"
};

export const isBuiltin = (id: string): id is BuiltinId => Object.prototype.hasOwnProperty.call(AGENT_LABELS, id);

// Paths are placed on a command line, so anything a shell could expand is refused.
export function isSafePath(path: string): boolean {
  return path.length > 0 && !/["`$%!^&|<>\r\n]/.test(path) && !path.endsWith("\\");
}

export type Mode = "read" | "auto" | "full";

// One-shot run for the chat view. The prompt is always sent on stdin.
// "read" changes no files. "auto" may edit project files. "full" runs everything without asking.
export function chatArgs(cli: CliId, referenceFolders: string[], mode: Mode = "read"): string[] {
  // Extra folders become writable once edits are allowed, so they are only added in read mode.
  const dirs = mode === "read" ? referenceFolders.filter(isSafePath) : [];
  switch (cli) {
    case "claude":
      return [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        mode === "full" ? "bypassPermissions" : mode === "auto" ? "acceptEdits" : "plan",
        ...dirs.flatMap((d) => ["--add-dir", d])
      ];
    case "codex":
      // No --add-dir: for Codex it grants write access. Its read-only sandbox can already read.
      return [
        "exec",
        "--json",
        ...(mode === "full"
          ? ["--dangerously-bypass-approvals-and-sandbox"]
          : ["--sandbox", mode === "auto" ? "workspace-write" : "read-only"]),
        "--skip-git-repo-check",
        "-"
      ];
    case "copilot":
      return [
        "-s",
        ...(mode === "auto" ? ["--allow-tool=write"] : []),
        ...(mode === "full" ? ["--allow-all-tools", "--allow-all-paths"] : []),
        ...dirs.map((d) => `--add-dir=${d}`)
      ];
  }
}

// Quotes one word for a terminal command line. Paths with characters a shell would act on are refused.
export function quoteArg(a: string): string {
  if (/^[A-Za-z0-9_=:./-]+$/.test(a)) return a;
  if (/["`$!\r\n]/.test(a) || a.endsWith("\\"))
    throw new Error("A path has characters that are not safe on a command line.");
  return `"${a}"`;
}

/** What Fix with Dev Chat may do. It edits files only when the person has chosen that, and never has full access. */
export const fixMode = (setting: unknown): Mode => (setting === "auto" ? "auto" : "read");

/** The request Fix with Dev Chat sends, worded for what the agent is allowed to do. */
export function fixRequest(mode: Mode, details: string): string {
  const task =
    mode === "read"
      ? "Explain this error from my terminal. Find the root cause in the project and show the smallest change that would fix it. Do not change any files."
      : "Fix this error from my terminal. Find the root cause in the project, make the smallest change that fixes it, then tell me what you changed and how to check it.";
  return [task, "", details].join("\n");
}

/**
 * What an interactive Claude Code needs to work on one session with the same rights as the chat. A session that has
 * nothing saved yet is started under the given id.
 */
export function sessionArgs(session: { id: string; isNew: boolean }, referenceFolders: string[], mode: Mode): string[] {
  const chat = chatArgs("claude", referenceFolders, mode);
  return [session.isNew ? "--session-id" : "--resume", session.id, ...chat.slice(chat.indexOf("--permission-mode"))];
}

/** A program and its arguments as one command line. */
export const shellCommand = (executable: string, args: string[]) => [executable, ...args].map(quoteArg).join(" ");

// Interactive run in a terminal, where the CLI asks before it edits or runs anything.
// Only fixed text and checked paths go on the command line. Requests are passed in a file.
export function terminalCommand(
  cli: CliId,
  executable: string,
  extraArgs: string[],
  context?: { file: string; dir: string }
): string {
  const quote = quoteArg;
  if (context && ![context.file, context.dir].every(isSafePath)) {
    throw new Error("The storage path has characters that are not safe on a command line.");
  }
  const parts = [quote(executable)];
  if (context) {
    if (cli === "copilot") parts.push("-i");
    parts.push(quote(`Read the file '${context.file}' and do what it asks.`));
    if (cli === "claude") parts.push("--add-dir", quote(context.dir));
    if (cli === "copilot") parts.push(quote(`--add-dir=${context.dir}`));
  }
  return [...parts, ...extraArgs.map(quote)].join(" ");
}

// Arguments typed into Settings reach a command line (through cmd.exe on Windows), so characters that a shell
// could act on are refused. Spaces are fine: each argument is quoted as one.
export const isSafeArg = (arg: string) => arg.length <= 1000 && !/["`^&|<>%\r\n\0]/.test(arg);

export function safeArgs(args: unknown, what: string): string[] {
  if (args === undefined) return [];
  if (!Array.isArray(args) || !args.every((a) => typeof a === "string")) {
    throw new Error(`${what} must be a list of text values.`);
  }
  const bad = (args as string[]).find((a) => !isSafeArg(a));
  if (bad !== undefined)
    throw new Error(`${what} contains a character that is not allowed on a command line: ${bad.slice(0, 40)}`);
  // On Windows a final backslash would escape the closing quote and join this argument to the next.
  const open = (args as string[]).find((a) => a.endsWith("\\"));
  if (open !== undefined) throw new Error(`${what} cannot end in a backslash: ${open.slice(0, 40)}`);
  return args as string[];
}

/** Splits a typed line into arguments. Single or double quotes keep words together. */
export function splitArgs(line: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote = "";
  let started = false;
  for (const ch of line) {
    if (quote) {
      if (ch === quote) quote = "";
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || current) out.push(current);
      current = "";
      started = false;
    } else current += ch;
  }
  if (started || current) out.push(current);
  return out;
}

/** The reverse of splitArgs, for showing saved arguments in an input box. */
export const joinArgs = (args: string[]) => args.map((a) => (/[\s'"]/.test(a) || !a ? `"${a}"` : a)).join(" ");

export type PromptVia = "stdin" | "file";
export type OutputFormat = "text" | "claude" | "codex";

// An agent defined in Settings (devtool.ai.customAgents): any command that reads a request and prints an answer.
export interface CustomAgent {
  id: string;
  label: string;
  command: string;
  args: string[];
  prompt: PromptVia;
  output: OutputFormat;
  terminalArgs?: string[];
  cwd?: string;
  env: Record<string, string>;
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Reads the customAgents setting. Entries that cannot be used are skipped and described in `problems`. */
export function parseCustomAgents(raw: unknown): { agents: CustomAgent[]; problems: string[] } {
  const agents: CustomAgent[] = [];
  const problems: string[] = [];
  if (raw === undefined || raw === null) return { agents, problems };
  if (!Array.isArray(raw)) return { agents, problems: ["devtool.ai.customAgents must be a list."] };
  raw.forEach((item: Record<string, unknown>, i) => {
    const name = typeof item?.label === "string" && item.label ? item.label : `entry ${i + 1}`;
    try {
      if (typeof item !== "object" || item === null) throw new Error("Not an object.");
      const id = String(item.id ?? "");
      if (!/^[a-z][a-z0-9_-]{0,31}$/.test(id)) throw new Error("id must be 1-32 lowercase letters, digits, - or _.");
      if (isBuiltin(id) || agents.some((a) => a.id === id)) throw new Error(`id "${id}" is already used.`);
      const command = String(item.command ?? "").trim();
      if (!command) throw new Error("command is missing.");
      if (!isSafePath(command)) throw new Error("command has characters that are not safe on a command line.");
      const prompt = item.prompt === undefined ? "stdin" : item.prompt;
      if (prompt !== "stdin" && prompt !== "file") throw new Error('prompt must be "stdin" or "file".');
      const output = item.output === undefined ? "text" : item.output;
      if (output !== "text" && output !== "claude" && output !== "codex") {
        throw new Error('output must be "text", "claude" or "codex".');
      }
      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries((item.env as object | undefined) ?? {})) {
        if (!ENV_NAME.test(k) || typeof v !== "string") throw new Error(`env.${k} is not valid.`);
        env[k] = v;
      }
      agents.push({
        id,
        label: String(item.label || id).slice(0, 40),
        command,
        args: safeArgs(item.args, "args"),
        prompt,
        output,
        terminalArgs: item.terminalArgs === undefined ? undefined : safeArgs(item.terminalArgs, "terminalArgs"),
        cwd: typeof item.cwd === "string" && item.cwd.trim() ? item.cwd.trim() : undefined,
        env
      });
    } catch (e) {
      problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  });
  return { agents, problems };
}

/** Replaces {promptFile} and {workspace} in arguments. */
export function fillArgs(args: string[], vars: { promptFile?: string; workspace?: string }): string[] {
  return args.map((a) =>
    a.replace(/\{(promptFile|workspace)\}/g, (_, key: "promptFile" | "workspace") => {
      const value = vars[key];
      if (value === undefined) throw new Error(`{${key}} is not available here.`);
      if (!isSafePath(value)) throw new Error(`The ${key} path has characters that are not safe on a command line.`);
      return value;
    })
  );
}
