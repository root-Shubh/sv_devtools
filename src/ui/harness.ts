// The AI side of Dev Tool: chat view, terminal watcher and "Fix in terminal".
// Nothing leaves the machine until the user sends a message or asks for a fix.
import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { promises as fs } from "fs";
import { AgentId, AGENT_LABELS, CliId, Mode, chatArgs, isSafePath, terminalCommand } from "../ai/agents";
import { AgentEvent, createParser } from "../ai/events";
import * as path from "path";
import { Attachment, buildPrompt } from "../ai/prompt";
import { TerminalMonitor, Run } from "../terminal/monitor";
import { Connections } from "./connections";
import { cachedIndex } from "../index/indexer";
import { Running, startServer } from "../mcp/server";
import { mcpArgs, mcpConfigJson } from "../mcp/client";

const config = () => vscode.workspace.getConfiguration("devtool");
const executable = (cli: CliId) => config().get<string>(`ai.${cli}Path`, "") || cli;
const referenceFolders = () => config().get<string[]>("ai.referenceFolders", []);
const codeIndex = cachedIndex(() => [
  ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
  ...referenceFolders()
]);

async function gitDiff(): Promise<string> {
  const git = vscode.extensions.getExtension("vscode.git");
  if (!git) return "";
  const api = (await git.activate()).getAPI(1);
  const diffs: string[] = await Promise.all(
    api.repositories.map(async (r: { diff(cached: boolean): Promise<string> }) =>
      [await r.diff(true), await r.diff(false)].filter(Boolean).join("\n")
    )
  );
  return diffs.filter(Boolean).join("\n");
}

function runAttachment(run: Run | undefined): Attachment[] {
  if (!run) return [];
  return [
    {
      title: `Terminal command (${run.running ? "still running" : `exit ${run.exitCode ?? "unknown"}`})`,
      body: `$ ${run.command}\n${run.output}`
    }
  ];
}

async function collect(kinds: string[], monitor: TerminalMonitor, editor = vscode.window.activeTextEditor) {
  const out: Attachment[] = [];
  if (kinds.includes("terminal")) out.push(...runAttachment(monitor.latestProblem()));
  if (kinds.includes("problems")) {
    const lines = vscode.languages
      .getDiagnostics()
      .flatMap(([uri, list]) =>
        list
          .filter((d) => d.severity <= vscode.DiagnosticSeverity.Warning)
          .map((d) => `${vscode.workspace.asRelativePath(uri)}:${d.range.start.line + 1} ${d.message}`)
      );
    out.push({ title: "Problems", body: lines.slice(0, 200).join("\n") });
  }
  if (kinds.includes("selection") && editor && !editor.selection.isEmpty) {
    out.push({
      title: `Selection from ${vscode.workspace.asRelativePath(editor.document.uri)}`,
      body: editor.document.getText(editor.selection)
    });
  }
  if (kinds.includes("diff")) out.push({ title: "Git diff", body: await gitDiff() });
  return out;
}

// Owns the shared tool server and the agents' integrated terminals.
class AgentHost implements vscode.Disposable {
  private server: Promise<Running> | undefined;
  private readonly terminals = new Map<CliId, vscode.Terminal>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly connections: Connections
  ) {}

  private storage(...parts: string[]): string {
    return vscode.Uri.joinPath(this.context.globalStorageUri, ...parts).fsPath;
  }

  // Starts the tool server on first use and writes this CLI's MCP config.
  async tools(cli: CliId, mode: Mode | "terminal") {
    this.server ??= startServer({
      ssh: this.connections.ssh,
      db: this.connections.db,
      secret: (k) => this.context.secrets.get(k),
      setting: (k) => config().get<string>(k, ""),
      index: codeIndex
    });
    const { url, token } = await this.server;
    const file = this.storage(`mcp-${cli}.json`);
    await fs.mkdir(this.storage(), { recursive: true });
    const extra = config().get<Record<string, object>>("mcp.servers", {});
    await fs.writeFile(file, mcpConfigJson(cli, url, token, extra), { encoding: "utf8", mode: 0o600 });
    return { args: mcpArgs(cli, url, file, mode), env: { DEVTOOL_MCP_TOKEN: token } };
  }

  // Shows the agent's own terminal. A request is handed to a new one in a file, or typed into an open one.
  async terminal(agent: AgentId, request?: { typed: string; prompt: string }, fresh = false): Promise<void> {
    if (agent === "api") {
      void vscode.window.showInformationMessage("Terminals need a CLI agent: pick Claude Code, Codex or Copilot.");
      return;
    }
    const open = this.terminals.get(agent);
    if (open && open.exitStatus === undefined && !fresh) {
      open.show();
      // Not submitted: you press Enter after reading it.
      if (request?.typed) open.sendText(request.typed.replace(/\s+/g, " "), false);
      return;
    }
    const tools = await this.tools(agent, "terminal");
    let file: { file: string; dir: string } | undefined;
    if (request) {
      const dir = this.storage("context");
      await fs.rm(dir, { recursive: true, force: true }); // keep only the latest context on disk
      await fs.mkdir(dir, { recursive: true });
      file = { file: this.storage("context", `request-${Date.now()}.md`), dir };
      await fs.writeFile(file.file, request.prompt, { encoding: "utf8", mode: 0o600 });
    }
    const command = terminalCommand(agent, executable(agent), tools.args, file);
    const terminal = vscode.window.createTerminal({ name: `Agent: ${AGENT_LABELS[agent]}`, env: tools.env });
    this.terminals.set(agent, terminal);
    terminal.show();
    terminal.sendText(command);
  }

  dispose(): void {
    void this.server?.then((s) => s.close());
  }
}

interface ChatMessage {
  type: string;
  text?: string;
  agent?: AgentId;
  context?: string[];
  mode?: Mode;
  file?: string;
}

// One conversation shown in any number of places: the sidebar and a popped-out window.
class ChatView implements vscode.WebviewViewProvider {
  private abort: AbortController | undefined;
  private history: string[] = [];
  private transcript: object[] = []; // replayed when another surface opens
  private readonly surfaces = new Set<vscode.Webview>();
  private panel: vscode.WebviewPanel | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly monitor: TerminalMonitor,
    private readonly host: AgentHost
  ) {}

  private fullConfirmed = false;

  async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
    await this.attach(view.webview);
    view.onDidDispose(() => this.surfaces.delete(view.webview));
  }

  private async attach(webview: vscode.Webview): Promise<void> {
    const { buildChatHtml } = await import("../ai/chatHtml");
    webview.options = { enableScripts: true, localResourceRoots: [] };
    webview.onDidReceiveMessage((m: ChatMessage) => void this.onMessage(webview, m));
    webview.html = buildChatHtml(randomBytes(16).toString("base64"));
  }

  async popOut(): Promise<void> {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel("devtool.chatPanel", "Dev Tool Chat", vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: []
    });
    this.panel = panel;
    const webview = panel.webview;
    panel.onDidDispose(() => {
      this.surfaces.delete(webview);
      this.panel = undefined;
    });
    await this.attach(webview);
    // Moves the active editor, which is the new panel, into its own window.
    await vscode.commands.executeCommand("workbench.action.moveEditorToNewWindow");
  }

  dispose(): void {
    this.abort?.abort();
    this.panel?.dispose();
  }

  private emit(message: object): void {
    this.transcript.push(message);
    if (this.transcript.length > 2000) this.transcript.splice(0, 500);
    for (const surface of this.surfaces) void surface.postMessage(message);
  }

  private async onMessage(webview: vscode.Webview, m: ChatMessage): Promise<void> {
    const agent = m.agent && m.agent in AGENT_LABELS ? m.agent : "claude";
    try {
      if (m.type === "ready") {
        await webview.postMessage({ type: "init", agent: this.context.globalState.get("devtool.ai.agent", "claude") });
        for (const message of this.transcript) await webview.postMessage(message);
        this.surfaces.add(webview);
      } else if (m.type === "agent") {
        await this.context.globalState.update("devtool.ai.agent", agent);
      } else if (m.type === "popout") {
        await this.popOut();
      } else if (m.type === "stop") {
        this.abort?.abort();
      } else if (m.type === "clear") {
        this.abort?.abort();
        this.abort = undefined;
        this.history = [];
        this.transcript = [];
        for (const surface of this.surfaces) void surface.postMessage({ type: "cleared" });
      } else if (m.type === "open" && m.file) {
        await this.openFile(m.file);
      } else if (m.type === "review") {
        await vscode.commands.executeCommand("workbench.view.scm");
      } else if (m.type === "fix") {
        const kinds = m.context?.length ? m.context : ["terminal", "problems"];
        const request = m.text || "Find the cause of this problem and fix it.";
        const prompt = buildPrompt(request, await collect(kinds, this.monitor), referenceFolders());
        await this.host.terminal(agent, { typed: "", prompt }, true);
      } else if (m.type === "terminal") {
        const text = m.text ?? "";
        const prompt = text ? buildPrompt(text, await collect(m.context ?? [], this.monitor), referenceFolders()) : "";
        await this.host.terminal(agent, text ? { typed: text, prompt } : undefined);
      } else if (m.type === "send" && m.text) {
        const mode = m.mode === "full" || m.mode === "auto" ? m.mode : "read";
        if (mode === "full" && !(await this.confirmFull())) {
          this.emit({ type: "error", message: "Full access was not confirmed. Nothing was sent." });
        } else await this.send(agent, mode, m.text, m.context ?? []);
      }
    } catch (err) {
      this.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }

  private async confirmFull(): Promise<boolean> {
    if (this.fullConfirmed) return true;
    const choice = await vscode.window.showWarningMessage(
      "Give the agent full access for this session?",
      {
        modal: true,
        detail:
          "It can run any command on this computer and on your saved servers, edit files and query your databases without asking. Text from logs or web pages could steer it."
      },
      "Allow full access"
    );
    return (this.fullConfirmed = choice === "Allow full access");
  }

  // Paths come from agent output, so only files inside the project or a reference folder are opened.
  private async openFile(file: string): Promise<void> {
    const roots = [
      ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath),
      ...referenceFolders().filter(isSafePath)
    ];
    const full = path.resolve(roots[0] ?? "", file);
    const inside = roots.some((r) => {
      const rel = path.relative(r, full);
      return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
    });
    if (inside) await vscode.window.showTextDocument(vscode.Uri.file(full), { preview: true });
  }

  private async send(agent: AgentId, mode: Mode, text: string, kinds: string[]): Promise<void> {
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.emit({ type: "user", text });
    const request = [...this.history, `User: ${text}`].join("\n\n").slice(-30000);
    let answer = "";
    const handle = (event: AgentEvent) => {
      if (this.abort !== abort) return;
      if (event.kind === "text") answer += event.text;
      this.emit({ type: "event", event });
    };
    try {
      const prompt = buildPrompt(request, await collect(kinds, this.monitor), referenceFolders());
      if (agent === "api") {
        const { streamApi } = await import("../ai/api");
        const provider = config().get<"anthropic" | "openai">("ai.api.provider", "anthropic");
        const model = config().get<string>("ai.api.model", "");
        if (!model) throw new Error("Set devtool.ai.api.model in Settings first.");
        const apiKey = (await this.context.secrets.get(`devtool.ai.key.${provider}`)) ?? "";
        const baseUrl = config().get<string>("ai.api.baseUrl", "");
        await streamApi(
          { provider, model, apiKey, baseUrl, prompt },
          (t) => handle({ kind: "text", text: t }),
          abort.signal
        );
      } else {
        const { runCli } = await import("../ai/runCli");
        const cwd = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
        if (mode !== "read" && !cwd) throw new Error("Open a folder before letting an agent edit files.");
        const parser = createParser(agent);
        const onData = (chunk: string) => parser.push(chunk).forEach(handle);
        const tools = await this.host.tools(agent, mode);
        const args = [...chatArgs(agent, referenceFolders(), mode)];
        // Codex reads the prompt from "-", which has to stay last.
        args.splice(agent === "codex" ? args.length - 1 : args.length, 0, ...tools.args);
        await runCli(executable(agent), args, cwd, prompt, onData, abort.signal, tools.env);
        parser.end().forEach(handle);
      }
      if (this.abort !== abort) return;
      this.history.push(`User: ${text}`, `Assistant: ${answer}`);
      this.emit({ type: "done", review: mode !== "read" && agent !== "api" });
    } catch (err) {
      if (this.abort !== abort) return;
      if (abort.signal.aborted) this.emit({ type: "done", note: "Stopped." });
      else throw err;
    }
  }
}

export function registerHarness(context: vscode.ExtensionContext): void {
  const monitor = new TerminalMonitor();
  const connections = new Connections(context);
  const host = new AgentHost(context, connections);
  const chat = new ChatView(context, monitor, host);

  const fix = async (run?: Run) => {
    const target = run && "command" in run ? run : monitor.latestProblem();
    if (!target) {
      void vscode.window.showInformationMessage(
        "No terminal output captured yet. Run a command in a terminal with shell integration."
      );
      return;
    }
    const agent = context.globalState.get<AgentId>("devtool.ai.agent", "claude");
    const attachments = [...runAttachment(target), ...(await collect(["problems"], monitor))];
    const prompt = buildPrompt(
      "This terminal command has a problem. Find the cause and fix it.",
      attachments,
      referenceFolders()
    );
    await host.terminal(agent === "api" ? "claude" : agent, { typed: "", prompt }, true);
  };

  context.subscriptions.push(
    monitor,
    chat,
    host,
    ...connections.register(),
    vscode.commands.registerCommand("devtool.codeMap", async () => (await import("./codeMap")).openCodeMap(codeIndex)),
    vscode.commands.registerCommand("devtool.agent.terminal", () =>
      host
        .terminal(context.globalState.get<AgentId>("devtool.ai.agent", "claude"))
        .catch((e) => void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : e}`))
    ),
    vscode.commands.registerCommand("devtool.chat.popOut", () => chat.popOut()),
    vscode.window.registerWebviewViewProvider("devtool.chat", chat, {
      webviewOptions: { retainContextWhenHidden: true }
    }),
    vscode.window.registerTreeDataProvider("devtool.terminalIssues", monitor),
    vscode.commands.registerCommand("devtool.terminal.fix", (run?: Run) =>
      fix(run).catch((e) => void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : e}`))
    ),
    vscode.commands.registerCommand("devtool.terminal.clear", () => monitor.clear()),
    vscode.commands.registerCommand("devtool.ai.setApiKey", async () => {
      const provider = await vscode.window.showQuickPick(["anthropic", "openai"], { title: "API provider" });
      if (!provider) return;
      const key = await vscode.window.showInputBox({
        title: `API key for ${provider}`,
        prompt: "Stored in VS Code secret storage. Leave empty to remove it.",
        password: true,
        ignoreFocusOut: true
      });
      if (key === undefined) return;
      if (key) await context.secrets.store(`devtool.ai.key.${provider}`, key.trim());
      else await context.secrets.delete(`devtool.ai.key.${provider}`);
    })
  );
}
