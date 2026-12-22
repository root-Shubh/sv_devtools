// The one integrated terminal that runs the chat's Claude Code session. It remembers which terminal that is, so
// that it is found again after VS Code reloads, and it makes sure the CLI in it has gone before the chat writes.
import * as vscode from "vscode";
import type { ChildProcess } from "child_process";
import { Mode } from "../ai/agents";
import { killTree } from "../ai/runCli";

export type Side = "chat" | "terminal";

export interface LiveTerminal {
  /** The session the CLI in the terminal was started on. */
  id: string;
  name: string;
  /** The shell's process. It is the same after a reload, and another after VS Code restarts. */
  pid?: number;
  mode: Mode;
  /** The side that is live. */
  side: Side;
  /** When the terminal was given the session. */
  since: number;
  /** When the session file last read into the chat was written. */
  read: number;
  /** The CLI has ended and left the shell, so it has to be started again. */
  exited?: boolean;
}

const KEY = "devtool.ai.claudeTerminal";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Types a command into a terminal. PowerShell needs "&" to run a quoted program path. */
export function typeCommand(terminal: vscode.Terminal, command: string): void {
  const call = /pwsh|powershell/i.test(vscode.env.shell) && command.startsWith('"') ? `& ${command}` : command;
  terminal.sendText(call);
}

export class SessionTerminal implements vscode.Disposable {
  private terminal: vscode.Terminal | undefined;
  private readonly watchers: vscode.Disposable[];

  constructor(
    private readonly state: vscode.Memento,
    /** The person closed the terminal. */
    onClosed: (was: LiveTerminal) => void
  ) {
    this.watchers = [
      vscode.window.onDidCloseTerminal(async (closed) => {
        if (!(await this.isOurs(closed))) return;
        const was = this.saved;
        this.forget();
        if (was) onClosed(was);
      }),
      // Needs shell integration. Without it the CLI leaving is not noticed.
      vscode.window.onDidEndTerminalShellExecution(async (e) => {
        const line = e.execution.commandLine.value;
        if (this.saved && line.includes(this.saved.id) && (await this.isOurs(e.terminal)))
          this.update({ exited: true });
      })
    ];
  }

  get saved(): LiveTerminal | undefined {
    return this.state.get<LiveTerminal>(KEY);
  }

  update(patch: Partial<LiveTerminal>): void {
    const saved = this.saved;
    if (saved) void this.state.update(KEY, { ...saved, ...patch });
  }

  private forget(): void {
    this.terminal = undefined;
    void this.state.update(KEY, undefined);
  }

  private async isOurs(terminal: vscode.Terminal): Promise<boolean> {
    if (terminal === this.terminal) return true;
    const saved = this.saved;
    return !!saved?.pid && terminal.name === saved.name && (await terminal.processId) === saved.pid;
  }

  /**
   * "open": the terminal is there. "detached": its process still runs but VS Code has not handed the terminal back
   * after a reload. "none": there is no such terminal.
   */
  async find(): Promise<"open" | "detached" | "none"> {
    if (this.terminal && this.terminal.exitStatus === undefined) return "open";
    const saved = this.saved;
    if (!saved) return "none";
    for (const terminal of vscode.window.terminals) {
      if (terminal.exitStatus === undefined && (await this.isOurs(terminal))) {
        this.terminal = terminal;
        return "open";
      }
    }
    if (saved.pid && alive(saved.pid)) return "detached";
    this.forget();
    return "none";
  }

  async start(
    options: vscode.TerminalOptions & { name: string },
    command: string,
    live: Omit<LiveTerminal, "name" | "pid">
  ): Promise<void> {
    const terminal = vscode.window.createTerminal(options);
    this.terminal = terminal;
    await this.state.update(KEY, { ...live, name: options.name });
    terminal.show();
    typeCommand(terminal, command);
    this.update({ pid: await terminal.processId });
  }

  /** Shows the terminal. `typed` is put on its input line and not submitted. */
  show(typed?: string): void {
    this.terminal?.show();
    if (typed) this.terminal?.sendText(typed.replace(/\s+/g, " "), false);
  }

  /** Starts the CLI again in the same shell. */
  restart(command: string): void {
    if (!this.terminal) return;
    this.update({ exited: false });
    this.terminal.show();
    typeCommand(this.terminal, command);
  }

  /** Ends the shell and everything in it, and settles once it has gone. */
  async close(): Promise<void> {
    const terminal = this.terminal;
    this.forget(); // first, so that this is not taken for the person closing it
    if (!terminal) return;
    const pid = await terminal.processId;
    if (pid && alive(pid)) killTree({ pid, kill: () => false } as unknown as ChildProcess, true);
    terminal.dispose();
    for (let i = 0; i < 100 && pid && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
  }

  // The terminal is left running: it outlives a reload.
  dispose(): void {
    for (const watcher of this.watchers) watcher.dispose();
  }
}
