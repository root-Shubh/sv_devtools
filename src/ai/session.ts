// One long-running Claude Code process for a whole conversation. Each message is one JSON line on its stdin
// (`--input-format stream-json`), so start-up happens once and the CLI keeps its own context. The session id
// outlives the process: after it ends, the next message continues the conversation with `--resume`.
// Nothing here needs VS Code.
import type { ChildProcessWithoutNullStreams } from "child_process";
import { aborted, killTree, RunWatch, safeErrors, startCli, startError } from "./runCli";

/** How to start the CLI. A different value for any of these restarts it and resumes the conversation. */
export interface Launch {
  executable: string;
  /** Print-mode arguments with stream-json output. Input format and resume are added here. */
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
  /** Anything else read only at start-up, such as the contents of a config file named in `args`. */
  extra?: string;
}

export interface Turn {
  text: string;
  signal: AbortSignal;
  /** Each JSON event line that belongs to this message. */
  onLine: (line: string) => void;
  watch?: RunWatch;
  /** Called when the message has been handed to the CLI. */
  onSent?: () => void;
}

export interface SessionOptions {
  /** The session to continue, for example the one saved before VS Code closed. */
  sessionId?: string;
  /** Called whenever the id changes, so that it can be saved. */
  onSessionId?: (id: string | undefined) => void;
  /** How long an interrupted or closing process may take before it is killed. */
  graceMs?: number;
}

/** The session to resume no longer exists. Its id has been forgotten: send again to start a new one. */
export class SessionNotFound extends Error {
  constructor() {
    super("The earlier Claude session could not be found.");
    this.name = "SessionNotFound";
  }
}

// The id is placed on a command line.
export const isSessionId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9-]{8,80}$/.test(id);
const NOT_FOUND = /No conversation found with session ID/i;

interface Active {
  turn: Turn;
  done: () => void;
  fail: (e: Error) => void;
  /** The CLI has started on this message. */
  started: boolean;
}

interface Proc {
  child: ChildProcessWithoutNullStreams;
  key: string;
  resumed: boolean;
  /** Settles when the process has ended. */
  closed: Promise<void>;
  exited: boolean;
  active?: Active;
  /** Set while a stopped message is still finishing, and settles when it has. */
  draining?: { done: Promise<void>; finish: () => void };
  /** The CLI is answering something of its own, such as a background task that ended. */
  ownTurn: boolean;
  /** Results still to come that do not belong to the current message. */
  skip: number;
  tools: Set<string>;
  initSeen: boolean;
  pending: string;
  errors: string;
  noise: string;
  watch: RunWatch;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export class ClaudeSession {
  private proc: Proc | undefined;
  private id: string | undefined;
  private controls = 0;
  /** Settles when the last process that was killed has gone, so that two never write one session. */
  private gone: Promise<void> = Promise.resolve();
  private readonly grace: number;

  constructor(private readonly options: SessionOptions = {}) {
    this.id = isSessionId(options.sessionId) ? options.sessionId : undefined;
    this.grace = options.graceMs ?? 5000;
  }

  /** The conversation the next message goes to. Undefined before the first one. */
  get sessionId(): string | undefined {
    return this.id;
  }

  /** Whether a CLI process is up. */
  get running(): boolean {
    return !!this.proc && !this.proc.exited;
  }

  /** Continues another conversation from the next message on. Undefined starts a new one. */
  resume(id: string | undefined): void {
    if (id !== undefined && !isSessionId(id)) throw new Error("That is not a session id.");
    this.kill();
    this.setId(id);
  }

  /** Ends the conversation: the process goes and the next message starts a new session. */
  reset(): void {
    this.resume(undefined);
  }

  /** Ends the process and keeps the session id. Settles once it has gone, so that another can take over. */
  async end(): Promise<void> {
    const proc = this.proc;
    if (!proc) return this.gone;
    this.proc = undefined;
    this.gone = proc.closed;
    if (proc.active || proc.draining) killTree(proc.child);
    else proc.child.stdin.end(); // lets the CLI save and leave by itself
    const timer = setTimeout(() => killTree(proc.child), this.grace);
    await proc.closed;
    clearTimeout(timer);
  }

  /** Ends the process before returning. For when the extension is shutting down. */
  dispose(): void {
    this.kill(true);
  }

  /** Sends one message and settles when the CLI has answered it. Aborting stops only this message. */
  async send(launch: Launch, turn: Turn): Promise<void> {
    if (turn.signal.aborted) throw aborted();
    // A stopped message is allowed to finish first.
    while (this.proc?.draining) await this.proc.draining.done;
    await this.gone;
    if (turn.signal.aborted) throw aborted();

    const key = JSON.stringify([launch.executable, launch.args, launch.cwd, launch.env, launch.extra]);
    if (this.proc && (this.proc.key !== key || this.proc.exited || this.proc.active)) await this.end();
    if (turn.signal.aborted) throw aborted();
    const proc = (this.proc ??= this.start(launch, key, turn.watch ?? {}));

    await new Promise<void>((resolve, reject) => {
      const stop = () => {
        this.interrupt(proc);
        reject(aborted());
      };
      const settle = () => {
        turn.signal.removeEventListener("abort", stop);
        proc.active = undefined;
      };
      proc.active = {
        turn,
        started: false,
        done: () => {
          settle();
          resolve();
        },
        fail: (e) => {
          settle();
          reject(e);
        }
      };
      proc.watch = turn.watch ?? {};
      proc.errors = "";
      proc.noise = "";
      proc.tools.clear();
      if (proc.ownTurn) proc.skip = 1;
      turn.signal.addEventListener("abort", stop, { once: true });
      this.write(proc, { type: "user", message: { role: "user", content: [{ type: "text", text: turn.text }] } });
      turn.onSent?.();
    });
  }

  private setId(id: string | undefined): void {
    if (id === this.id) return;
    this.id = id;
    this.options.onSessionId?.(id);
  }

  private write(proc: Proc, message: object): void {
    const line = `${JSON.stringify(message)}\n`;
    proc.watch.raw?.("stdin", line);
    proc.child.stdin.write(line);
  }

  private start(launch: Launch, key: string, watch: RunWatch): Proc {
    const resume = this.id;
    const args = [...launch.args, "--input-format", "stream-json", ...(resume ? ["--resume", resume] : [])];
    const child = startCli(launch.executable, args, launch.cwd, launch.env ?? {}, watch);
    let closed: () => void = () => undefined;
    const proc: Proc = {
      child,
      key,
      resumed: !!resume,
      closed: new Promise<void>((r) => (closed = r)),
      exited: false,
      ownTurn: false,
      skip: 0,
      tools: new Set(),
      initSeen: false,
      pending: "",
      errors: "",
      noise: "",
      watch
    };
    let finished = false;
    const finish = (code: number | null, error?: Error) => {
      if (finished) return;
      finished = true;
      proc.exited = true;
      if (proc.pending.trim()) this.line(proc, proc.pending);
      proc.pending = "";
      const said = safeErrors(proc.errors, proc.active?.turn.text ?? "");
      proc.watch.log?.(error ? `Could not start: ${error.message}` : `Exited with code ${code}.${said && `\n${said}`}`);
      if (proc.active) proc.watch.raw?.("exit", error ? `could not start: ${error.message}` : `exit code ${code}`);
      if (proc.resumed && !proc.initSeen && NOT_FOUND.test(proc.errors)) this.notFound(proc);
      const why = proc.errors.trim() || proc.noise.trim() || `${launch.executable} exited with code ${code}`;
      proc.active?.fail(error ?? new Error(why));
      proc.draining?.finish();
      proc.draining = undefined;
      if (this.proc === proc) this.proc = undefined;
      closed();
    };
    child.stdout.setEncoding("utf8").on("data", (d: string) => {
      const lines = (proc.pending + d).split("\n");
      proc.pending = lines.pop() ?? "";
      for (const line of lines) this.line(proc, line);
    });
    child.stderr.setEncoding("utf8").on("data", (d: string) => {
      proc.watch.raw?.("stderr", d);
      proc.errors = (proc.errors + d).slice(-2000);
      if (proc.active) proc.watch.stderr?.(safeErrors(proc.errors, proc.active.turn.text));
    });
    child.stdin.on("error", () => undefined); // the process may exit before reading; "close" reports it
    child.on("error", (e: NodeJS.ErrnoException) => finish(null, startError(launch.executable, e)));
    child.on("close", (code) => finish(code));
    // A program the CLI left behind can hold the output open, so "close" alone is not enough.
    child.on("exit", (code) => {
      proc.exited = true;
      setTimeout(() => finish(code), 2000).unref();
    });
    return proc;
  }

  // The session to resume is gone, so it is forgotten and the message can be sent again.
  private notFound(proc: Proc): void {
    this.setId(undefined);
    proc.active?.fail(new SessionNotFound());
    this.drop(proc);
  }

  private line(proc: Proc, raw: string): void {
    const text = raw.replace(/\r$/, "");
    if (!text.trim()) return;
    let event: any;
    try {
      event = text.startsWith("{") ? JSON.parse(text) : undefined;
    } catch {
      event = undefined;
    }
    const init = event?.type === "system" && event.subtype === "init";
    proc.watch.raw?.("stdout", `${text}\n`, init && proc.initSeen);
    // Wrappers print their own lines, such as "Checking for updates...". They are not part of the answer.
    if (!event) {
      proc.noise = `${proc.noise}${text}\n`.slice(-2000);
      return;
    }
    if (event.type === "control_request") return this.refuse(proc, event);
    if (event.type === "control_response") return;
    if (event.type === "result" && proc.resumed && NOT_FOUND.test(String(event.errors))) return this.notFound(proc);
    if (init) {
      proc.initSeen = true;
      if (isSessionId(event.session_id)) this.setId(event.session_id);
    }
    if (proc.draining) {
      if (event.type === "result") {
        proc.draining.finish();
        proc.draining = undefined;
      }
      return;
    }
    const active = proc.active;
    if (!active || proc.skip) {
      if (event.type === "result") {
        proc.ownTurn = false;
        if (proc.skip) proc.skip--;
      } else if (init || event.type === "assistant") proc.ownTurn = true;
      return;
    }
    active.started ||= init;
    for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
      if (block.type === "tool_use") proc.tools.add(String(block.id));
      if (block.type === "tool_result") proc.tools.delete(String(block.tool_use_id));
    }
    active.turn.onLine(text);
    if (event.type === "result") active.done();
  }

  // The chat cannot answer the CLI's questions, so anything that asks is turned down instead of left waiting.
  private refuse(proc: Proc, event: any): void {
    const request_id = event.request_id;
    const response =
      event.request?.subtype === "can_use_tool"
        ? {
            subtype: "success",
            request_id,
            response: { behavior: "deny", message: "Dev Chat cannot ask for permission. Choose another mode." }
          }
        : { subtype: "error", request_id, error: "Dev Chat does not support this request." };
    this.write(proc, { type: "control_response", response });
  }

  // Stop. The CLI is asked to drop the message and stays up. If a tool is running, or it has not started on
  // the message, the whole process tree is ended instead, so that nothing it started is left running.
  private interrupt(proc: Proc): void {
    const active = proc.active;
    if (!active) return;
    proc.active = undefined;
    proc.watch.log?.("Stopped before it finished.");
    if (!active.started || proc.tools.size || proc.exited) {
      proc.watch.raw?.("exit", "stopped before it finished");
      this.drop(proc);
      return;
    }
    const timer = setTimeout(() => {
      this.drop(proc);
      proc.draining?.finish();
      proc.draining = undefined;
    }, this.grace);
    let finish: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      finish = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    proc.draining = { done, finish };
    const request_id = `devtool-stop-${++this.controls}`;
    this.write(proc, { type: "control_request", request_id, request: { subtype: "interrupt" } });
  }

  private kill(wait = false): void {
    const proc = this.proc;
    if (!proc) return;
    proc.active?.fail(aborted());
    proc.draining?.finish();
    proc.draining = undefined;
    this.drop(proc, wait);
  }

  // Kills a process that will not be used again.
  private drop(proc: Proc, wait = false): void {
    if (this.proc === proc) this.proc = undefined;
    this.gone = proc.closed;
    killTree(proc.child, wait);
  }
}
