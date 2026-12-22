// Watches commands run in VS Code terminals (needs shell integration) and records errors and warnings.
// Each open terminal is a section of its own. Clearing removes the issues, never the terminal's section.
import { limit } from "../limits";
import * as vscode from "vscode";
import { cleanOutput, findIssues, Finding } from "./detect";
import { redact } from "../ai/redact";

export interface Run {
  id: number;
  command: string;
  terminal: string;
  output: string;
  exitCode: number | undefined;
  findings: Finding[];
  running: boolean;
  /** Set by Clear while the command still runs, so only output printed after it is analysed. */
  reset?: boolean;
}

export interface Session {
  id: number;
  name: string;
  terminal: vscode.Terminal;
  runs: Run[];
}

/** One line of a run, as the tree and the analyser panel refer to it. */
export interface Issue {
  session: Session;
  run: Run;
  finding: Finding;
}

export type Node = Session | Run | Issue;

// Agent terminals draw full-screen interfaces, which are not build output.
const isAgent = (t: vscode.Terminal) => t.name.startsWith("Agent: ");
const isSession = (n: Node): n is Session => "terminal" in n && "runs" in n;
const isIssue = (n: Node): n is Issue => "finding" in n;
export const failed = (r: Run) => !!r.exitCode || r.findings.some((f) => f.severity === "error");
export const hasIssues = (r: Run) => failed(r) || r.findings.length > 0;

export class TerminalMonitor implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly sessions = new Map<vscode.Terminal, Session>();
  private readonly live = new Map<vscode.TerminalShellExecution, Run>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly log = vscode.window.createOutputChannel("Dev Tool Terminal", { log: true });
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private readonly subscriptions: vscode.Disposable[];
  private nextId = 1;

  constructor() {
    this.status.command = "devtool.terminal.fix";
    this.subscriptions = [
      vscode.window.onDidStartTerminalShellExecution((e) => void this.watch(e)),
      vscode.window.onDidEndTerminalShellExecution((e) => {
        const run = this.live.get(e.execution);
        if (!run) return;
        this.live.delete(e.execution);
        run.exitCode = e.exitCode;
        run.running = false;
        this.finish(run);
      }),
      vscode.window.onDidOpenTerminal((terminal) => {
        if (isAgent(terminal)) return;
        this.sessionFor(terminal);
        this.changed.fire();
      }),
      // A closed terminal is no longer active, so its section goes with it.
      vscode.window.onDidCloseTerminal((terminal) => {
        if (!this.sessions.delete(terminal)) return;
        this.changed.fire();
        this.showStatus();
      })
    ];
    // Terminals that were open before the extension started.
    for (const terminal of vscode.window.terminals) if (!isAgent(terminal)) this.sessionFor(terminal);
  }

  private sessionFor(terminal: vscode.Terminal): Session {
    let session = this.sessions.get(terminal);
    if (!session) {
      session = { id: this.nextId++, name: terminal.name, terminal, runs: [] };
      this.sessions.set(terminal, session);
    }
    session.name = terminal.name;
    return session;
  }

  private async watch(e: vscode.TerminalShellExecutionStartEvent): Promise<void> {
    if (!vscode.workspace.getConfiguration("devtool").get<boolean>("terminal.watch", true)) return;
    if (isAgent(e.terminal)) return;
    const session = this.sessionFor(e.terminal);
    const run: Run = {
      id: this.nextId++,
      command: redact(e.execution.commandLine.value),
      terminal: e.terminal.name,
      output: "",
      exitCode: undefined,
      findings: [],
      running: true
    };
    this.live.set(e.execution, run);
    session.runs.unshift(run);
    session.runs.length = Math.min(session.runs.length, limit("terminal.maxRuns"));
    this.changed.fire();
    let raw = "";
    let timer: NodeJS.Timeout | undefined;
    const update = () => {
      timer = undefined;
      if (run.reset) return; // cleared while waiting: the next output starts a fresh view
      run.output = redact(cleanOutput(raw));
      run.findings = findIssues(run.output);
      this.changed.fire();
      this.showStatus();
    };
    // read() must be called as soon as the command starts, or early output is lost.
    for await (const data of e.execution.read()) {
      if (run.reset) {
        raw = "";
        run.reset = false;
      }
      raw = (raw + data).slice(-limit("terminal.maxOutputCharacters"));
      timer ??= setTimeout(update, 300); // long-running processes (dev servers) update as they print
    }
    if (timer) clearTimeout(timer);
    if (!run.reset) update();
    // The end event can arrive before the stream is drained.
    if (!run.running) this.finish(run);
  }

  private readonly logged = new WeakSet<Run>();

  private finish(run: Run): void {
    this.changed.fire();
    this.showStatus();
    if (this.logged.has(run) || (!run.findings.length && !run.exitCode) || !run.output) return;
    this.logged.add(run);
    this.log.error(`[${run.terminal}] ${run.command} (exit ${run.exitCode ?? "unknown"})`);
    for (const f of run.findings) {
      if (f.severity === "error") this.log.error(f.line);
      else this.log.warn(f.line);
    }
  }

  /** Every open terminal, the one with the newest command first. */
  all(): Session[] {
    for (const s of this.sessions.values()) s.name = s.terminal.name;
    return [...this.sessions.values()].sort((a, b) => (b.runs[0]?.id ?? 0) - (a.runs[0]?.id ?? 0));
  }

  find(sessionId: number, runId: number, line: string): Issue | undefined {
    const session = this.all().find((s) => s.id === sessionId);
    const run = session?.runs.find((r) => r.id === runId);
    const finding = run?.findings.find((f) => f.line === line);
    return session && run && finding ? { session, run, finding } : undefined;
  }

  /** The newest run that failed or printed errors, else the newest run. */
  latestProblem(): Run | undefined {
    const runs = this.all()
      .flatMap((s) => s.runs)
      .sort((a, b) => b.id - a.id);
    return runs.find(failed) ?? runs[0];
  }

  counts(session: Session): { errors: number; warnings: number } {
    const all = session.runs.flatMap((r) => r.findings);
    const errors = all.filter((f) => f.severity === "error").length;
    return { errors, warnings: all.length - errors };
  }

  /** Clears the issues of one terminal, or of every terminal. The terminals themselves stay listed. */
  clear(session?: Session): void {
    for (const s of session ? [session] : this.sessions.values()) {
      for (const run of s.runs) {
        // A command that is still running keeps its place and starts fresh: only later output counts.
        if (run.running) {
          run.reset = true;
          run.output = "";
          run.findings = [];
          run.exitCode = undefined;
        }
      }
      s.runs = s.runs.filter((r) => r.running);
    }
    this.changed.fire();
    this.showStatus();
  }

  private showStatus(): void {
    const all = [...this.sessions.values()].flatMap((s) => s.runs.flatMap((r) => r.findings));
    const errors = all.filter((f) => f.severity === "error").length;
    this.status.text = `$(error) ${errors} $(warning) ${all.length - errors} Fix`;
    this.status.tooltip = "Terminal issues. Click to fix the latest with your agent.";
    if (all.length) this.status.show();
    else this.status.hide();
  }

  // Terminals that share a name are told apart by a number, as VS Code lists them.
  private label(session: Session): string {
    const same = this.all().filter((s) => s.name === session.name);
    return same.length > 1 ? `${session.name} (${same.indexOf(session) + 1})` : session.name;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (isIssue(node)) {
      const { finding, run, session } = node;
      const item = new vscode.TreeItem(finding.line);
      item.id = `issue:${run.id}:${finding.line}`;
      item.iconPath = new vscode.ThemeIcon(
        finding.severity,
        new vscode.ThemeColor(finding.severity === "error" ? "errorForeground" : "editorWarning.foreground")
      );
      item.tooltip = `${finding.line}\n\nClick to see what it means and how to fix it.`;
      item.contextValue = "devtool.issue";
      item.command = { command: "devtool.terminal.analyse", title: "Analyse", arguments: [{ session, run, finding }] };
      return item;
    }
    if (isSession(node)) {
      const { errors, warnings } = this.counts(node);
      const item = new vscode.TreeItem(
        this.label(node),
        errors + warnings || node.runs.some(hasIssues)
          ? vscode.TreeItemCollapsibleState.Expanded
          : vscode.TreeItemCollapsibleState.None
      );
      item.id = `session:${node.id}`;
      item.description =
        errors + warnings
          ? [errors && `${errors} errors`, warnings && `${warnings} warnings`].filter(Boolean).join(", ")
          : "no issues";
      item.iconPath = new vscode.ThemeIcon(
        "terminal",
        errors
          ? new vscode.ThemeColor("errorForeground")
          : warnings
            ? new vscode.ThemeColor("editorWarning.foreground")
            : undefined
      );
      item.contextValue = "devtool.terminalSession";
      return item;
    }
    const item = new vscode.TreeItem(
      node.command || "(command)",
      node.findings.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None
    );
    item.id = `run:${node.id}`;
    item.description = `${node.running ? "running" : node.exitCode === undefined ? "" : `exit ${node.exitCode}`}`;
    item.iconPath = new vscode.ThemeIcon(
      node.running ? "sync" : failed(node) ? "error" : node.findings.length ? "warning" : "pass"
    );
    item.contextValue = "devtool.run";
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.all();
    if (isIssue(node)) return [];
    if (isSession(node)) return node.runs.filter(hasIssues);
    return node.findings.map((finding): Issue => {
      const session = [...this.sessions.values()].find((s) => s.runs.includes(node)) as Session;
      return { session, run: node, finding };
    });
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
    this.log.dispose();
    this.status.dispose();
    this.changed.dispose();
  }
}
