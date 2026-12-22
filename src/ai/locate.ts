// Finds a program on this computer without running it. Pure apart from the injected file check, so it is
// tested without VS Code. VS Code started from a dock or start menu often has a shorter PATH than a
// terminal, so a few well-known install folders are searched as well.
import * as path from "path";

export interface LocateEnv {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
  exists(file: string): boolean;
}

export interface Located {
  /** Full path of the program. */
  path: string;
  /** Where it was found: the setting, the PATH, or a well-known folder. */
  source: "setting" | "path" | "known";
}

/** Expands `~`, `${workspaceFolder}` and `${env:NAME}` in a path typed into Settings. */
export function expandPath(value: string, e: Pick<LocateEnv, "env" | "home">, workspace?: string): string {
  let out = value.trim();
  if (out === "~" || out.startsWith("~/") || out.startsWith("~\\")) out = e.home + out.slice(1);
  out = out.replace(/\$\{workspaceFolder\}/g, workspace ?? "");
  return out.replace(/\$\{env:([A-Za-z0-9_]+)\}/g, (_, name: string) => e.env[name] ?? "");
}

function names(program: string, e: Pick<LocateEnv, "platform" | "env">): string[] {
  if (e.platform !== "win32") return [program];
  if (/\.[A-Za-z0-9]{1,4}$/.test(program)) return [program];
  const extensions = (e.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  // Windows cannot run a file without an extension. npm puts a shell script of that name next to the .cmd file.
  return extensions.map((x) => program + x.toLowerCase());
}

function pathDirs(e: Pick<LocateEnv, "platform" | "env">): string[] {
  const raw = e.env.PATH ?? e.env.Path ?? "";
  return raw
    .split(e.platform === "win32" ? ";" : ":")
    .map((d) => d.trim().replace(/^"|"$/g, ""))
    .filter(Boolean);
}

/** Folders where these tools are usually installed, searched after PATH. */
export function knownDirs(e: Pick<LocateEnv, "platform" | "env" | "home">): string[] {
  const join = e.platform === "win32" ? path.win32.join : path.posix.join;
  const home = (...p: string[]) => join(e.home, ...p);
  const shared = [
    home(".local", "bin"),
    home(".claude", "local"),
    home(".npm-global", "bin"),
    home(".volta", "bin"),
    home(".bun", "bin"),
    home(".cargo", "bin"),
    home("bin")
  ];
  if (e.platform === "darwin") {
    return [
      ...shared,
      "/opt/homebrew/bin",
      "/usr/local/bin",
      "/opt/homebrew/opt/libpq/bin",
      "/opt/homebrew/opt/mysql-client/bin"
    ];
  }
  if (e.platform === "win32") {
    const system = e.env.SystemRoot ?? "C:\\Windows";
    const programs = [
      e.env.ProgramFiles ?? "C:\\Program Files",
      e.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)"
    ];
    return [
      e.env.APPDATA ? join(e.env.APPDATA, "npm") : home("AppData", "Roaming", "npm"),
      e.env.LOCALAPPDATA ? join(e.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links") : "",
      ...shared,
      join(system, "System32", "OpenSSH"),
      ...programs.flatMap((p) => [
        join(p, "Git", "usr", "bin"),
        join(p, "Git", "bin"),
        join(p, "PuTTY"),
        ...["17", "16", "15", "14", "13"].map((v) => join(p, "PostgreSQL", v, "bin")),
        join(p, "MySQL", "MySQL Server 8.4", "bin"),
        join(p, "MySQL", "MySQL Server 8.0", "bin"),
        join(p, "MySQL", "MySQL Shell 8.0", "bin"),
        join(p, "sqlite"),
        join(p, "sqlite-tools")
      ])
    ].filter(Boolean);
  }
  return [...shared, "/usr/local/bin", "/usr/bin", "/snap/bin", "/home/linuxbrew/.linuxbrew/bin"];
}

const hasSeparator = (p: string) => p.includes("/") || p.includes("\\");

/**
 * Finds `program`. A configured value wins: a full path must exist, a bare name is looked up like any other.
 * Returns undefined when nothing was found, so the caller can ask the person to install or locate it.
 */
export function locate(program: string, e: LocateEnv, configured = "", workspace?: string): Located | undefined {
  const wanted = configured.trim() ? expandPath(configured, e, workspace) : "";
  if (wanted && hasSeparator(wanted)) {
    return e.exists(wanted) ? { path: wanted, source: "setting" } : undefined;
  }
  const name = wanted || program;
  const join = e.platform === "win32" ? path.win32.join : path.posix.join;
  const search = (dirs: string[], source: Located["source"]): Located | undefined => {
    for (const dir of dirs) {
      for (const candidate of names(name, e)) {
        const full = join(dir, candidate);
        if (e.exists(full)) return { path: full, source };
      }
    }
    return undefined;
  };
  return search(pathDirs(e), "path") ?? search(knownDirs(e), "known");
}

/** What to put on a command line: the bare name when the PATH finds it, else the full path. */
export function commandFor(program: string, found: Located, configured = ""): string {
  return found.source === "path" && !configured.trim() ? program : found.path;
}
