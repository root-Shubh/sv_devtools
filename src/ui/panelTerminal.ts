// The terminal drawn inside the chat panel: the CLI runs in a pseudo-terminal from the node-pty library that
// VS Code itself ships, so the extension carries no native code. Nothing here imports VS Code.
import type { ChildProcess } from "child_process";
import * as os from "os";
import * as path from "path";
import { killTree } from "../ai/runCli";
import type { LiveTerminal } from "./sessionTerminal";

interface PtyProcess {
  pid: number;
  onData(listener: (data: string) => void): void;
  onExit(listener: (e: { exitCode: number }) => void): void;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

export interface PtyLibrary {
  spawn(file: string, args: string[] | string, options: object): PtyProcess;
}

/** VS Code's own node-pty, or undefined when this version keeps it somewhere else. */
export function loadPty(appRoot: string | undefined, load: (id: string) => unknown = require): PtyLibrary | undefined {
  if (!appRoot) return undefined;
  for (const folder of ["node_modules.asar", "node_modules", "node_modules.asar.unpacked"]) {
    try {
      const library = load(path.join(appRoot, folder, "node-pty")) as PtyLibrary;
      if (typeof library?.spawn === "function") return library;
    } catch {
      // Not in this folder.
    }
  }
  return undefined;
}

export interface PanelEvents {
  /** Output to draw. `reset` clears the screen first. */
  output: (data: string, reset: boolean) => void;
  /** The CLI ended by itself and the chat can take the conversation back. */
  closed: (was: LiveTerminal) => void;
}

interface StartOptions {
  name: string;
  cwd?: unknown;
  env?: Record<string, string | null | undefined>;
}

const KEPT = 200_000;
const size = (n: unknown, fallback: number) =>
  typeof n === "number" && Number.isFinite(n) ? Math.min(1000, Math.max(2, Math.floor(n))) : fallback;

export class PanelTerminal {
  private proc: PtyProcess | undefined;
  private live: LiveTerminal | undefined;
  private options: StartOptions | undefined;
  private gone: Promise<void> = Promise.resolve();
  private cols = 80;
  private rows = 24;
  private kept = "";

  constructor(
    private readonly library: PtyLibrary,
    private readonly events: PanelEvents
  ) {}

  get saved(): LiveTerminal | undefined {
    return this.live;
  }

  /** What is on screen, for a page that has just opened. */
  get screen(): string {
    return this.kept;
  }

  update(patch: Partial<LiveTerminal>): void {
    if (this.live) this.live = { ...this.live, ...patch };
  }

  // It lives and dies with the extension, so it is never left running out of reach.
  async find(): Promise<"open" | "detached" | "none"> {
    return this.live ? "open" : "none";
  }

  async start(options: StartOptions, command: string, live: Omit<LiveTerminal, "name" | "pid">): Promise<void> {
    await this.close();
    this.options = options;
    this.live = { ...live, name: options.name };
    this.run(command);
  }

  restart(command: string): void {
    if (!this.live) return;
    this.update({ exited: false });
    this.run(command);
  }

  /** `typed` is put on the input line and not submitted. */
  show(typed?: string): void {
    if (typed) this.input(typed.replace(/\s+/g, " "));
  }

  input(data: unknown): void {
    if (typeof data === "string" && !this.live?.exited) this.proc?.write(data);
  }

  resize(cols: unknown, rows: unknown): void {
    this.cols = size(cols, this.cols);
    this.rows = size(rows, this.rows);
    try {
      this.proc?.resize(this.cols, this.rows);
    } catch {
      // The program ended between the resize being asked for and made.
    }
  }

  private write(data: string, reset = false): void {
    this.kept = ((reset ? "" : this.kept) + data).slice(-KEPT);
    this.events.output(data, reset);
  }

  private run(command: string): void {
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries({ ...process.env, ...this.options?.env, TERM: "xterm-256color" })) {
      // ELECTRON_RUN_AS_NODE belongs to VS Code's own process and would change how other programs start.
      if (typeof value === "string" && key !== "ELECTRON_RUN_AS_NODE") env[key] = value;
    }
    const cwd = typeof this.options?.cwd === "string" ? this.options.cwd : os.homedir();
    const windows = process.platform === "win32";
    this.write("", true);
    let proc: PtyProcess;
    try {
      // The command line is already quoted, and its parts were checked when it was built.
      proc = this.library.spawn(
        windows ? process.env.ComSpec || "cmd.exe" : "/bin/sh",
        windows ? `/d /s /c "${command}"` : ["-c", command],
        { name: "xterm-256color", cols: this.cols, rows: this.rows, cwd, env }
      );
    } catch (e) {
      this.update({ exited: true });
      this.write(`Could not start the terminal: ${e instanceof Error ? e.message : String(e)}\r\n`);
      return;
    }
    this.proc = proc;
    this.update({ pid: proc.pid });
    let ended: () => void = () => undefined;
    this.gone = new Promise<void>((r) => (ended = r));
    proc.onData((data) => {
      if (this.proc === proc) this.write(data);
    });
    proc.onExit(({ exitCode }) => {
      ended();
      if (this.proc !== proc) return;
      this.proc = undefined;
      const was = this.live;
      if (!was) return;
      if (exitCode === 0) {
        this.live = undefined;
        this.events.closed(was);
        return;
      }
      // Left on screen, so that the reason can be read.
      this.update({ exited: true });
      this.write(`\r\n[Exited with code ${exitCode}. Press Chat to go back, or Terminal to start again.]\r\n`);
    });
  }

  private end(wait: boolean): PtyProcess | undefined {
    const proc = this.proc;
    this.proc = undefined;
    if (!proc) return undefined;
    killTree({ pid: proc.pid, kill: () => false } as unknown as ChildProcess, wait);
    try {
      proc.kill();
    } catch {
      // It had already gone.
    }
    return proc;
  }

  /** Ends the program and everything it started, and settles once it has gone. */
  async close(): Promise<void> {
    this.live = undefined;
    if (!this.end(false)) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.gone, new Promise<void>((r) => (timer = setTimeout(r, 5000)))]);
    clearTimeout(timer);
  }

  dispose(): void {
    this.live = undefined;
    this.end(true);
  }
}
