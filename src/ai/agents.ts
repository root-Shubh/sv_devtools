// Command lines for the installed coding CLIs. Pure, so it can be tested without VS Code.
export type CliId = "claude" | "codex" | "copilot";
export type AgentId = CliId | "api";

export const AGENT_LABELS: Record<AgentId, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  copilot: "Copilot CLI",
  api: "API model"
};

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

// Interactive run in a terminal, where the CLI asks before it edits or runs anything.
// Only fixed text and checked paths go on the command line. Requests are passed in a file.
export function terminalCommand(
  cli: CliId,
  executable: string,
  extraArgs: string[],
  context?: { file: string; dir: string }
): string {
  const quote = (a: string) => {
    if (/^[A-Za-z0-9_=:./-]+$/.test(a)) return a;
    if (/["`$!\r\n]/.test(a) || a.endsWith("\\"))
      throw new Error("A path has characters that are not safe on a command line.");
    return `"${a}"`;
  };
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
