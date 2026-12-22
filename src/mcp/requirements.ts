// Which programs Connections needs, how to install them, and the command template for custom SSH clients.
// Pure, so it is tested without VS Code.
import { isSafeArg, isSafePath, splitArgs } from "../ai/agents";
import type { DbConnection, SshConnection } from "./validate";

export type ToolId = "ssh" | "psql" | "mysql" | "sqlite3";

export interface ToolInfo {
  id: ToolId;
  label: string;
  /** The setting that holds a custom location (under devtool.). */
  setting: string;
  /** What it is used for, in a few words. */
  use: string;
  install: Record<"win32" | "darwin" | "linux", string>;
}

export const REQUIREMENTS_URL = "https://github.com/root-Shubh/sv_devtools#connection-requirements";

export const TOOL_INFO: Record<ToolId, ToolInfo> = {
  ssh: {
    id: "ssh",
    label: "SSH client",
    setting: "ssh.path",
    use: "Connect to saved servers, and let agents run commands on them.",
    install: {
      win32:
        'Turn on "OpenSSH Client" in Settings > Apps > Optional features, or install Git for Windows (it includes ssh). To use PuTTY or another client instead, set "devtool.ssh.command".',
      darwin: "ssh comes with macOS. If it is missing, install the Xcode command line tools: xcode-select --install.",
      linux: "Install the OpenSSH client, for example: sudo apt install openssh-client"
    }
  },
  psql: {
    id: "psql",
    label: "PostgreSQL client (psql)",
    setting: "db.psqlPath",
    use: "Open PostgreSQL connections and run read queries.",
    install: {
      win32:
        'Install the PostgreSQL "Command Line Tools" from postgresql.org/download/windows, then use Locate if it is not found.',
      darwin: "brew install libpq, then locate /opt/homebrew/opt/libpq/bin/psql.",
      linux: "Install the client package, for example: sudo apt install postgresql-client"
    }
  },
  mysql: {
    id: "mysql",
    label: "MySQL client (mysql)",
    setting: "db.mysqlPath",
    use: "Open MySQL connections and run read queries.",
    install: {
      win32: "Install MySQL Shell or MySQL Server from dev.mysql.com/downloads, then use Locate if it is not found.",
      darwin: "brew install mysql-client, then locate /opt/homebrew/opt/mysql-client/bin/mysql.",
      linux: "Install the client package, for example: sudo apt install mysql-client"
    }
  },
  sqlite3: {
    id: "sqlite3",
    label: "SQLite shell (sqlite3)",
    setting: "db.sqlite3Path",
    use: "Open SQLite files and run read queries.",
    install: {
      win32: 'Download "sqlite-tools" from sqlite.org/download.html and unzip it, then use Locate to pick sqlite3.exe.',
      darwin: "sqlite3 comes with macOS.",
      linux: "Install it, for example: sudo apt install sqlite3"
    }
  }
};

export const TOOL_IDS = Object.keys(TOOL_INFO) as ToolId[];

export function toolForDb(kind: DbConnection["kind"]): ToolId {
  return kind === "postgres" ? "psql" : kind === "mysql" ? "mysql" : "sqlite3";
}

/** The programs the saved connections need. */
export function toolsNeeded(ssh: readonly SshConnection[], db: readonly DbConnection[]): ToolId[] {
  const needed = new Set<ToolId>();
  if (ssh.length) needed.add("ssh");
  for (const c of db) needed.add(toolForDb(c.kind));
  return TOOL_IDS.filter((id) => needed.has(id));
}

export function installHint(id: ToolId, platform: NodeJS.Platform): string {
  const hints = TOOL_INFO[id].install;
  return platform === "win32" ? hints.win32 : platform === "darwin" ? hints.darwin : hints.linux;
}

export interface SshVars {
  target: string; // user@host, or host
  host: string;
  user: string;
  port: string;
  key: string;
}

/**
 * Turns the devtool.ssh.command template into a program and its arguments.
 * `[ ... ]` marks a part that is left out when a value inside it is empty, as in `plink -ssh [-P {port}] {target}`.
 * Values are never split again, so a key path with spaces stays one argument.
 */
export function renderCommand(template: string, vars: SshVars): { file: string; args: string[] } {
  const known = new Set(Object.keys(vars));
  const check = (text: string) => {
    for (const m of text.matchAll(/\{([A-Za-z]+)\}/g)) {
      if (!known.has(m[1])) throw new Error(`devtool.ssh.command has an unknown placeholder {${m[1]}}.`);
    }
  };
  check(template);
  const value = (name: string) => vars[name as keyof SshVars];
  const withGroups = template.replace(/\[([^[\]]*)\]/g, (_, inner: string) =>
    [...inner.matchAll(/\{([A-Za-z]+)\}/g)].every((m) => value(m[1])) ? inner : ""
  );
  const tokens = splitArgs(withGroups);
  if (!tokens.length) throw new Error("devtool.ssh.command is empty.");
  if (!tokens.every(isSafeArg)) throw new Error("devtool.ssh.command has a character that is not allowed.");
  const filled = tokens.map((token) =>
    token.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => {
      const v = value(name);
      if (!v)
        throw new Error(
          `devtool.ssh.command needs {${name}}, but this server has none. Put it in [ ] to make it optional.`
        );
      return v;
    })
  );
  if (!isSafePath(filled[0]))
    throw new Error("The program in devtool.ssh.command has characters that are not allowed.");
  return { file: filled[0], args: filled.slice(1) };
}
