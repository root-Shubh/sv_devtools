// Checks what was typed into the Connections form. Pure, no VS Code imports.
import { DbConnection, dbCommand, httpsBase, SshConnection, sshArgs } from "../mcp/validate";

export type Fields = Record<string, string>;
export type FormResult<T> = { ok: true; value: T } | { ok: false; errors: Fields };

export const SERVICES = ["github", "gitlab", "jira"] as const;
export type Service = (typeof SERVICES)[number];

const text = (f: Fields, key: string): string => String(f[key] ?? "").trim();

function checkName(f: Fields, taken: readonly string[], original: string | undefined, errors: Fields): string {
  const name = text(f, "name");
  if (!name) errors.name = "Enter a name.";
  else if (name !== original && taken.includes(name)) errors.name = "A connection with this name already exists.";
  return name;
}

function checkPort(f: Fields, errors: Fields): number | undefined {
  const raw = text(f, "port");
  if (!raw) return undefined;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.port = "Port must be a number from 1 to 65535.";
  return port;
}

function fails(check: () => unknown): boolean {
  try {
    check();
    return false;
  } catch {
    return true;
  }
}

const done = <T>(value: T, errors: Fields): FormResult<T> =>
  Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };

export function sshFromForm(
  f: Fields,
  taken: readonly string[],
  original: string | undefined,
  safePath: (p: string) => boolean
): FormResult<SshConnection> {
  const errors: Fields = {};
  const c: SshConnection = {
    name: checkName(f, taken, original, errors),
    host: text(f, "host"),
    user: text(f, "user") || undefined,
    port: checkPort(f, errors),
    identityFile: text(f, "identityFile") || undefined
  };
  if (!c.host) errors.host = "Enter a host name or an alias from ~/.ssh/config.";
  else if (fails(() => sshArgs({ name: "x", host: c.host }))) errors.host = "Use letters, digits, dots and dashes.";
  if (c.user && fails(() => sshArgs({ name: "x", host: "h", user: c.user })))
    errors.user = "Use letters, digits, dots, dashes and underscores.";
  if (c.identityFile && !safePath(c.identityFile))
    errors.identityFile = "This path has characters that are not allowed.";
  return done(c, errors);
}

export function dbFromForm(
  f: Fields,
  taken: readonly string[],
  original: string | undefined
): FormResult<DbConnection> {
  const errors: Fields = {};
  const kind = text(f, "kind") as DbConnection["kind"];
  if (!["postgres", "mysql", "sqlite"].includes(kind)) errors.kind = "Choose a database type.";
  const c: DbConnection = { kind, name: checkName(f, taken, original, errors), database: text(f, "database") };
  if (!c.database) errors.database = kind === "sqlite" ? "Enter the database file path." : "Enter the database name.";
  if (kind !== "sqlite") {
    c.host = text(f, "host") || undefined;
    c.port = checkPort(f, errors);
    c.user = text(f, "user") || undefined;
    for (const key of ["host", "user", "database"] as const) {
      const value = c[key];
      if (value && fails(() => dbCommand({ kind: "postgres", name: "x", database: value })))
        errors[key] = "Use letters, digits, dots, dashes and underscores.";
    }
  } else if (c.database.startsWith("-")) errors.database = "The path cannot start with a dash.";
  return done(c, errors);
}

export interface ServiceSettings {
  service: Service;
  token: string;
  url?: string;
  email?: string;
}

export function serviceFromForm(f: Fields, hasToken: boolean): FormResult<ServiceSettings> {
  const errors: Fields = {};
  const service = text(f, "service") as Service;
  if (!SERVICES.includes(service)) errors.service = "Choose a service.";
  const value: ServiceSettings = { service, token: text(f, "token") };
  if (!value.token && !hasToken) errors.token = "Paste a token.";
  if (service === "gitlab" || service === "jira") {
    value.url = text(f, "url");
    if (value.url && fails(() => httpsBase(value.url as string))) errors.url = "Use an https address.";
    if (service === "jira" && !value.url) errors.url = "Enter your Jira Cloud address.";
  }
  if (service === "jira") {
    value.email = text(f, "email");
    if (!value.email.includes("@")) errors.email = "Enter the email of the account that owns the token.";
  }
  return done(value, errors);
}
