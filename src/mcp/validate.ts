// Input checks for connection details and queries. Pure.
export interface SshConnection {
  name: string;
  host: string;
  user?: string;
  port?: number;
  identityFile?: string;
}

export interface DbConnection {
  name: string;
  kind: "postgres" | "mysql" | "sqlite";
  database: string; // file path for sqlite
  host?: string;
  port?: number;
  user?: string;
}

// No leading dash, so a value can never be read as an option by ssh or a database client.
export const isToken = (v: string) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(v);

export function sshArgs(c: SshConnection): string[] {
  if (!isToken(c.host) || (c.user && !isToken(c.user))) throw new Error("Invalid SSH host or user.");
  return [
    ...(c.port ? ["-p", String(Math.trunc(c.port))] : []),
    ...(c.identityFile ? ["-i", c.identityFile] : []),
    c.user ? `${c.user}@${c.host}` : c.host
  ];
}

export function dbCommand(c: DbConnection, sql?: string): { file: string; args: string[] } {
  if (c.kind === "sqlite") {
    if (c.database.startsWith("-")) throw new Error("Invalid database path.");
    return {
      file: "sqlite3",
      args: sql === undefined ? [c.database] : ["-readonly", "-safe", "-header", "-csv", c.database, sql]
    };
  }
  for (const v of [c.host ?? "localhost", c.user ?? "", c.database]) {
    if (v && !isToken(v)) throw new Error("Invalid database host, user or name.");
  }
  const port = c.port ? String(Math.trunc(c.port)) : undefined;
  if (c.kind === "postgres") {
    const args = [
      "-X",
      "-h",
      c.host ?? "localhost",
      ...(port ? ["-p", port] : []),
      ...(c.user ? ["-U", c.user] : []),
      "-d",
      c.database
    ];
    return { file: "psql", args: sql === undefined ? args : [...args, "-w", "-c", sql] };
  }
  const args = [
    "-h",
    c.host ?? "localhost",
    ...(port ? ["-P", port] : []),
    ...(c.user ? ["-u", c.user] : []),
    c.database
  ];
  return {
    file: "mysql",
    args: sql === undefined ? args : ["--init-command=SET SESSION TRANSACTION READ ONLY", ...args, "-e", sql]
  };
}

// A first guard only. The database account's own permissions are the real protection.
export function assertReadOnlySql(sql: string): string {
  const text = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with|show|explain|describe)\b/i.test(text) || /[;\\]/.test(text)) {
    throw new Error("Only a single read query is allowed (select, with, show, explain, describe).");
  }
  return text;
}

export function httpsBase(url: string): string {
  const base = url.trim().replace(/\/+$/, "");
  if (!/^https:\/\/[^\s@/?#]+(\/[^\s?#]*)?$/i.test(base)) throw new Error("The server URL must be an https address.");
  return base;
}
