// The Terminal Issues page. It shows each open terminal as a section and explains the chosen error.
// What it shows comes from the terminal monitor, on this machine. Nothing is sent anywhere from here.
import * as vscode from "vscode";
import * as path from "path";
import { promises as fs } from "fs";
import { randomBytes } from "crypto";
import { Analysis, analyse } from "../terminal/analyse";
import { failed, Issue, TerminalMonitor } from "../terminal/monitor";
import { buildIssuesHtml } from "./terminalIssuesHtml";

interface Message {
  type: string;
  session?: number;
  run?: number;
  line?: string;
  file?: string;
  col?: number;
}

interface Selection {
  session: number;
  run: number;
  line: string;
}

/** What the agent and the clipboard get: the analysis in plain text. */
export function describe(issue: Issue, a: Analysis): string {
  const { run, session } = issue;
  return [
    `${a.severity === "error" ? "Error" : "Warning"}: ${a.title}`,
    `Type: ${a.category}${a.code ? ` (${a.code})` : ""}`,
    a.location ? `Where: ${a.location.file}:${a.location.line}${a.location.col ? `:${a.location.col}` : ""}` : "",
    `Terminal: ${session.name}`,
    `Command: ${run.command}${run.exitCode === undefined ? "" : ` (exit ${run.exitCode})`}`,
    `Message: ${a.message}`,
    a.frames.length
      ? `Call chain, from the start to the failure:\n${a.frames.map((f) => `- ${f.text}${f.kind === "library" ? " [library]" : ""}`).join("\n")}`
      : "",
    `Likely causes:\n${a.causes.map((c) => `- ${c}`).join("\n")}`
  ]
    .filter(Boolean)
    .join("\n");
}

export class IssuesPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private selected: Selection | undefined;
  private readonly watcher: vscode.Disposable;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly monitor: TerminalMonitor,
    private readonly fix: (issue: Issue) => Promise<void>
  ) {
    this.watcher = monitor.onDidChangeTreeData(() => void this.post());
  }

  show(issue?: Issue): void {
    if (issue) this.selected = { session: issue.session.id, run: issue.run.id, line: issue.finding.line };
    if (this.panel) {
      this.panel.reveal(undefined, true);
      void this.post();
      return;
    }
    const panel = vscode.window.createWebviewPanel("devtool.issuesPage", "Terminal Issues", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [],
      retainContextWhenHidden: true
    });
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.svg");
    panel.onDidDispose(() => (this.panel = undefined));
    panel.webview.onDidReceiveMessage((m: Message) => void this.handle(m).catch(this.report));
    panel.webview.html = buildIssuesHtml(randomBytes(16).toString("hex"));
  }

  private readonly report = (e: unknown) =>
    void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : String(e)}`);

  private current(): Issue | undefined {
    const s = this.selected;
    return s ? this.monitor.find(s.session, s.run, s.line) : undefined;
  }

  private async handle(m: Message): Promise<void> {
    if (m.type === "ready") return this.post();
    if (m.type === "clearAll") return this.monitor.clear();
    if (m.type === "clearTerminal") {
      const session = this.monitor.all().find((s) => s.id === m.session);
      if (session) this.monitor.clear(session);
      return;
    }
    if (m.type === "select" && m.session !== undefined && m.run !== undefined && m.line !== undefined) {
      this.selected = { session: m.session, run: m.run, line: m.line };
      return this.post();
    }
    const issue = m.type === "fix" ? this.monitor.find(m.session ?? -1, m.run ?? -1, m.line ?? "") : this.current();
    if (m.type === "fix" && issue) return this.fix(issue);
    if (m.type === "copy" && issue) {
      await vscode.env.clipboard.writeText(describe(issue, analyse(issue.run.output, issue.finding)));
      void vscode.window.setStatusBarMessage("Dev Tool: error details copied.", 2500);
      return;
    }
    if (m.type === "open" && m.file)
      await openLocation(m.file, m.line === undefined ? undefined : Number(m.line), m.col);
  }

  private async post(): Promise<void> {
    if (!this.panel) return;
    const sessions = this.monitor.all().map((s) => ({
      id: s.id,
      name: s.name,
      ...this.monitor.counts(s),
      runs: s.runs.map((r) => ({
        id: r.id,
        command: r.command,
        exit: r.exitCode,
        running: r.running,
        failed: failed(r) && !r.findings.length,
        issues: r.findings.map((f) => ({ severity: f.severity, line: f.line }))
      }))
    }));
    const issue = this.current();
    if (!issue) this.selected = undefined;
    const detail = issue && {
      terminal: issue.session.name,
      command: issue.run.command,
      exit: issue.run.exitCode,
      running: issue.run.running,
      others: issue.run.findings.length - 1,
      analysis: analyse(issue.run.output, issue.finding)
    };
    await this.panel.webview.postMessage({
      type: "state",
      sessions,
      selected: this.selected ?? null,
      detail: detail ?? null
    });
  }

  dispose(): void {
    this.watcher.dispose();
    this.panel?.dispose();
  }
}

// The path comes from terminal output, so only files inside the open folders are opened.
async function openLocation(file: string, line: number | undefined, col: number | undefined): Promise<void> {
  const roots = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const cleaned = file.replace(/^file:\/\//, "");
  const candidates = path.isAbsolute(cleaned) ? [cleaned] : roots.map((r) => path.resolve(r, cleaned));
  for (const full of candidates) {
    const inside = roots.some((r) => {
      const rel = path.relative(r, full);
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
    if (!inside) continue;
    if (
      !(await fs.stat(full).then(
        (s) => s.isFile(),
        () => false
      ))
    )
      continue;
    const at = new vscode.Position(Math.max(0, (line ?? 1) - 1), Math.max(0, (col ?? 1) - 1));
    await vscode.window.showTextDocument(vscode.Uri.file(full), { selection: new vscode.Range(at, at), preview: true });
    return;
  }
  void vscode.window.showInformationMessage("Dev Tool: that file is not in the open folders.");
}
