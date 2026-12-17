// Runs a coding CLI once and streams its output. The prompt goes to stdin, never onto the command line.
import { spawn } from "child_process";
import { isSafePath } from "./agents";

export function runCli(
  executable: string,
  args: string[],
  cwd: string | undefined,
  prompt: string,
  onText: (t: string) => void,
  signal: AbortSignal,
  env: Record<string, string> = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Windows installs these CLIs as .cmd files, which need a shell. Arguments are then quoted.
    const windows = process.platform === "win32";
    if (windows && !isSafePath(executable)) {
      reject(new Error("The CLI path has characters that are not safe on a command line."));
      return;
    }
    const quote = (a: string) => (windows ? `"${a}"` : a);
    const child = spawn(quote(executable), args.map(quote), {
      cwd,
      shell: windows,
      signal,
      env: { ...process.env, ...env }
    });
    let errors = "";
    child.stdout.setEncoding("utf8").on("data", onText);
    child.stderr.setEncoding("utf8").on("data", (d: string) => (errors = (errors + d).slice(-2000)));
    child.on("error", (e: NodeJS.ErrnoException) =>
      reject(
        e.code === "ENOENT" ? new Error(`${executable} was not found. Install it or set its path in Settings.`) : e
      )
    );
    child.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(errors.trim() || `${executable} exited with code ${code}`))
    );
    child.stdin.on("error", () => undefined); // the process may exit before reading; "close" reports it
    child.stdin.end(prompt);
  });
}
