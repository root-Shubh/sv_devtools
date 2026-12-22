// Runs a coding CLI once and streams its output. The prompt goes to stdin, never onto the command line.
import { ChildProcess, execFile, spawn } from "child_process";
import * as path from "path";
import { isSafePath } from "./agents";
import { redact } from "./redact";

/** The exact traffic with a CLI, for verbose mode. */
export type RawPart = "command" | "stdin" | "stdout" | "stderr" | "exit";

/** What a caller may follow while the CLI runs. Only `raw` receives the prompt. */
export interface RunWatch {
  /** The command, how it ended and what it printed as errors, for an output channel. */
  log?: (line: string) => void;
  /** The end of the error output so far, each time it grows. */
  stderr?: (soFar: string) => void;
  /** Everything sent and received, unchanged. Environment variables appear by name only. */
  raw?: (part: RawPart, text: string) => void;
}

// Some CLIs repeat the request in their errors, and errors can quote a key.
function safeErrors(errors: string, prompt: string): string {
  const lines = errors.split(/\r?\n/).filter((l) => l.trim().length < 12 || !prompt.includes(l.trim()));
  return redact(lines.join("\n")).trim();
}

// Ends the CLI and everything it started. On Windows the direct child is only the shell around the real program.
function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === "win32") {
    const taskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe");
    execFile(taskkill, ["/pid", String(child.pid), "/t", "/f"], (error) => {
      if (error) child.kill();
    });
    return;
  }
  try {
    process.kill(-child.pid, "SIGTERM"); // the whole process group
  } catch {
    child.kill();
  }
}

export function runCli(
  executable: string,
  args: string[],
  cwd: string | undefined,
  prompt: string,
  onText: (t: string) => void,
  signal: AbortSignal,
  env: Record<string, string> = {},
  watch: RunWatch = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    // Windows installs these CLIs as .cmd files, which need a shell. Arguments are then quoted.
    const windows = process.platform === "win32";
    if (windows && !isSafePath(executable)) {
      reject(new Error("The CLI path has characters that are not safe on a command line."));
      return;
    }
    const aborted = () => Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    if (signal.aborted) {
      reject(aborted());
      return;
    }
    const quote = (a: string) => (windows ? `"${a}"` : a);
    watch.log?.(redact(`Running ${[executable, ...args].map((a) => `"${a}"`).join(" ")}`));
    const line = [quote(executable), ...args.map(quote)].join(" ");
    const added = Object.keys(env).join(", ");
    watch.raw?.(
      "command",
      `${line}\nfolder: ${cwd ?? process.cwd()}${windows ? "\nrun through: cmd.exe" : ""}${added ? `\nenvironment added (values hidden): ${added}` : ""}\n`
    );
    const child = spawn(quote(executable), args.map(quote), {
      cwd,
      shell: windows,
      detached: !windows, // its own process group, so that Stop can end all of it
      env: { ...process.env, ...env }
    });
    const stop = () => {
      killTree(child);
      watch.log?.("Stopped before it finished.");
      watch.raw?.("exit", "stopped before it finished");
      reject(aborted());
    };
    signal.addEventListener("abort", stop, { once: true });
    let errors = "";
    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      watch.raw?.("stdout", d);
      onText(d);
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      watch.raw?.("stderr", d);
      errors = (errors + d).slice(-2000);
      watch.stderr?.(safeErrors(errors, prompt));
    });
    child.on("error", (e: NodeJS.ErrnoException) => {
      signal.removeEventListener("abort", stop);
      watch.log?.(`Could not start: ${e.code ?? e.message}`);
      watch.raw?.("exit", `could not start: ${e.message}`);
      reject(
        e.code === "ENOENT" ? new Error(`${executable} was not found. Install it or set its path in Settings.`) : e
      );
    });
    child.on("close", (code) => {
      signal.removeEventListener("abort", stop);
      if (signal.aborted) return;
      watch.raw?.("exit", `exit code ${code}`);
      const said = safeErrors(errors, prompt);
      watch.log?.(`Exited with code ${code}.${said ? `\n${said}` : ""}`);
      if (code === 0) resolve();
      else reject(new Error(errors.trim() || `${executable} exited with code ${code}`));
    });
    child.stdin.on("error", () => undefined); // the process may exit before reading; "close" reports it
    watch.raw?.("stdin", prompt);
    child.stdin.end(prompt);
  });
}
