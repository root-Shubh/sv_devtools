// Watches commands run in VS Code terminals (needs shell integration) and records errors and warnings.
import * as vscode from "vscode";
import { cleanOutput, findIssues, Finding } from "./detect";
import { redact } from "../ai/redact";

export interface Run {
  command: string;
  terminal: string;
  output: string;
  exitCode: number | undefined;
  findings: Finding[];
  running: boolean;
}

const MAX_RUNS = 20;
const MAX_OUTPUT = 40000;

export class TerminalMonitor implements vscode.TreeDataProvider<Run | Finding>, vscode.Disposable {
  private readonly runs: Run[] = [];
  private readonly live = new Map<vscode.TerminalShellExecution, Run>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly log = vscode.window.createOutputChannel("Dev Tool Terminal", { log: true });
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private readonly subscriptions: vscode.Disposable[];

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
      })
    ];
  }

  private async watch(e: vscode.TerminalShellExecutionStartEvent): Promise<void> {
    if (!vscode.workspace.getConfiguration("devtool").get<boolean>("terminal.watch", true)) return;
    // Agent terminals draw full-screen interfaces, which are not build output.
    if (e.terminal.name.startsWith("Agent: ")) return;
    const run: Run = {
      command: redact(e.execution.commandLine.value),
      terminal: e.terminal.name,
      output: "",
      exitCode: undefined,
      findings: [],
      running: true
    };
    this.live.set(e.execution, run);
    this.runs.unshift(run);
    this.runs.length = Math.min(this.runs.length, MAX_RUNS);
    this.changed.fire();
    let raw = "";
    let timer: NodeJS.Timeout | undefined;
    const update = () => {
      timer = undefined;
      run.output = redact(cleanOutput(raw));
      run.findings = findIssues(run.output);
      this.changed.fire();
      this.showStatus();
    };
    // read() must be called as soon as the command starts, or early output is lost.
    for await (const data of e.execution.read()) {
      raw = (raw + data).slice(-MAX_OUTPUT);
      timer ??= setTimeout(update, 300); // long-running processes (dev servers) update as they print
    }
    if (timer) clearTimeout(timer);
    update();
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

  /** The newest run that failed or printed errors, else the newest run. */
  latestProblem(): Run | undefined {
    const bad = (r: Run) => !!r.exitCode || r.findings.some((f) => f.severity === "error");
    return this.runs.find(bad) ?? this.runs[0];
  }

  clear(): void {
    this.runs.length = 0;
    this.changed.fire();
    this.showStatus();
  }

  private showStatus(): void {
    const all = this.runs.flatMap((r) => r.findings);
    const errors = all.filter((f) => f.severity === "error").length;
    this.status.text = `$(error) ${errors} $(warning) ${all.length - errors} Fix`;
    this.status.tooltip = "Terminal issues. Click to fix the latest with your agent.";
    if (all.length) this.status.show();
    else this.status.hide();
  }

  getTreeItem(node: Run | Finding): vscode.TreeItem {
    if ("severity" in node) {
      const item = new vscode.TreeItem(node.line);
      item.iconPath = new vscode.ThemeIcon(
        node.severity,
        new vscode.ThemeColor(node.severity === "error" ? "errorForeground" : "editorWarning.foreground")
      );
      item.tooltip = node.line;
      return item;
    }
    const item = new vscode.TreeItem(
      node.command || "(command)",
      node.findings.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None
    );
    item.description = `${node.terminal}${node.running ? " · running" : ""}`;
    const failed = !!node.exitCode || node.findings.some((f) => f.severity === "error");
    item.iconPath = new vscode.ThemeIcon(
      node.running ? "sync" : failed ? "error" : node.findings.length ? "warning" : "pass"
    );
    item.contextValue = "devtool.run";
    return item;
  }

  getChildren(node?: Run | Finding): (Run | Finding)[] {
    if (!node) return this.runs;
    return "severity" in node ? [] : node.findings;
  }

  dispose(): void {
    this.subscriptions.forEach((s) => s.dispose());
    this.log.dispose();
    this.status.dispose();
    this.changed.dispose();
  }
}
