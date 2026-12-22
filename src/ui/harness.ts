// The AI side of Dev Tool: chat view, terminal watcher and "Fix in terminal".
// Nothing leaves the machine until the user sends a message or asks for a fix.
import * as vscode from "vscode";
import { randomBytes, randomUUID } from "crypto";
import { promises as fs } from "fs";
import {
  AgentId,
  CliId,
  Mode,
  chatArgs,
  fillArgs,
  sessionArgs,
  fixMode,
  fixRequest,
  isSafePath,
  shellCommand,
  terminalCommand
} from "../ai/agents";
import { AgentEvent, createParser } from "../ai/events";
import { slashNames } from "../claude/store";
import type { RawPart, RunWatch } from "../ai/runCli";
import { ClaudeSession, Launch, SessionNotFound } from "../ai/session";
import { continuedIn, HistoryItem, isDirectory, loadTranscript, SessionFile, Transcript } from "../ai/history";
import { PastSessions } from "./pastSessions";
import { loadPty, PanelTerminal } from "./panelTerminal";
import { LiveTerminal, SessionTerminal, Side, typeCommand } from "./sessionTerminal";
import { limit } from "../limits";
import { Traffic, TrafficEntry } from "../ai/traffic";
import * as path from "path";
import { Attachment, buildPrompt } from "../ai/prompt";
import { quietMessage, watchQuiet } from "../ai/quiet";
import { Issue, TerminalMonitor, Run, Session } from "../terminal/monitor";
import { analyse } from "../terminal/analyse";
import { Connections } from "./connections";
import { cachedIndex } from "../index/indexer";
import { Running, startServer } from "../mcp/server";
import { mcpArgs, mcpConfigJson } from "../mcp/client";
import {
  AgentNotFound,
  agentById,
  agentCommand,
  agentCwd,
  agentEnv,
  agents,
  claudeUserFolders,
  extraArgs,
  findAgent
} from "./agentConfig";
import { configureAgents } from "./chatSetup";
import { describe, IssuesPanel } from "./terminalIssues";
import { toolProgram } from "./programs";
import { ToolId } from "../mcp/requirements";

const config = () => vscode.workspace.getConfiguration("devtool");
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
  private readonly terminals = new Map<string, vscode.Terminal>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly connections: Connections
  ) {}

  private storage(...parts: string[]): string {
    return this.storagePath(...parts);
  }

  storagePath(...parts: string[]): string {
    return vscode.Uri.joinPath(this.context.globalStorageUri, ...parts).fsPath;
  }

  // Starts the tool server on first use and writes this CLI's MCP config.
  async tools(cli: CliId, mode: Mode | "terminal") {
    this.server ??= startServer({
      ssh: this.connections.ssh,
      db: this.connections.db,
      secret: (k) => this.context.secrets.get(k),
      setting: (k) => config().get<string>(k, ""),
      index: codeIndex,
      // A program that is missing throws an error that says how to install it, and the agent relays it.
      program: (name: ToolId) => toolProgram(name).command
    });
    const { url, token } = await this.server;
    const file = this.storage(`mcp-${cli}.json`);
    await fs.mkdir(this.storage(), { recursive: true });
    const extra = config().get<Record<string, object>>("mcp.servers", {});
    const json = mcpConfigJson(cli, url, token, extra);
    await fs.writeFile(file, json, { encoding: "utf8", mode: 0o600 });
    // The server and its token last until the extension is closed, which also ends the chat's CLI process.
    return { args: mcpArgs(cli, url, file, mode), env: { DEVTOOL_MCP_TOKEN: token }, config: json };
  }

  // Shows the agent's own terminal. A request is handed to a new one in a file, or typed into an open one.
  async terminal(agentId: AgentId, request?: { typed: string; prompt: string }, fresh = false): Promise<void> {
    const agent = agentById(agentId);
    if (agent.kind === "api") {
      void vscode.window.showInformationMessage(
        "Terminals need a CLI agent: pick Claude Code, Codex, Copilot or your own."
      );
      return;
    }
    const open = this.terminals.get(agent.id);
    if (open && open.exitStatus === undefined && !fresh) {
      open.show();
      // Not submitted: you press Enter after reading it.
      if (request?.typed) open.sendText(request.typed.replace(/\s+/g, " "), false);
      return;
    }
    const exe = agentCommand(agent);
    const tools = agent.cli ? await this.tools(agent.cli, "terminal") : { args: [], env: {} };
    const file = request && (await this.requestFile(request.prompt));
    const cwd = agentCwd(agent);
    const command = agent.custom
      ? shellCommand(exe, fillArgs(agent.custom.terminalArgs ?? [], { promptFile: file?.file, workspace: cwd }))
      : terminalCommand(agent.cli as CliId, exe, [...tools.args, ...extraArgs(agent)], file);
    const terminal = vscode.window.createTerminal({
      name: `Agent: ${agent.label}`,
      cwd,
      env: { ...agentEnv(agent), ...tools.env }
    });
    this.terminals.set(agent.id, terminal);
    terminal.show();
    typeCommand(terminal, command);
  }

  private async requestFile(prompt: string): Promise<{ file: string; dir: string }> {
    const dir = this.storage("context");
    await fs.rm(dir, { recursive: true, force: true }); // keep only the latest context on disk
    await fs.mkdir(dir, { recursive: true });
    const file = this.storage("context", `request-${Date.now()}.md`);
    await fs.writeFile(file, prompt, { encoding: "utf8", mode: 0o600 });
    return { file, dir };
  }

  /** The command and environment for an interactive Claude Code on one session. */
  async claudeSession(mode: Mode, session: { id: string; isNew: boolean }, prompt?: string) {
    const agent = agentById("claude");
    const exe = agentCommand(agent);
    const tools = await this.tools("claude", mode);
    const file = prompt ? await this.requestFile(prompt) : undefined;
    const args = sessionArgs(session, referenceFolders(), mode);
    const command = terminalCommand("claude", exe, [...args, ...tools.args, ...extraArgs(agent)], file);
    return { command, label: agent.label, env: { ...agentEnv(agent), ...tools.env } };
  }

  dispose(): void {
    void this.server?.then((s) => s.close());
  }
}

interface ChatMessage {
  data?: unknown;
  cols?: unknown;
  rows?: unknown;
  type: string;
  text?: string;
  agent?: AgentId;
  context?: string[];
  mode?: Mode;
  file?: string;
  on?: boolean;
  id?: string;
  seq?: number;
  query?: string;
  all?: boolean;
}

const SESSION = "devtool.ai.claudeSession";

interface SavedSession {
  id?: string;
  /** The reference folders that session has already been told about. */
  folders?: string;
  /** Where the session has to run, for one opened from the list. */
  cwd?: string;
}

/** How many entries of a past conversation are drawn at a time. */
const PAGE = 80;

interface Shown {
  title: string;
  cwd?: string;
  items: HistoryItem[];
  /** The first item drawn. */
  from: number;
  /** Why nothing can be sent to it. */
  readOnly?: string;
  /** Claude Code's id for it. */
  session: string;
}

const historyMessage = (shown: Shown) => ({
  type: "history",
  title: shown.title,
  cwd: shown.cwd,
  items: shown.items.slice(shown.from),
  earlier: shown.from,
  readOnly: shown.readOnly,
  session: shown.session
});

// One conversation shown in any number of places: the sidebar and a popped-out window.
class ChatView implements vscode.WebviewViewProvider {
  private abort: AbortController | undefined;
  private history: string[] = [];
  /** How many entries of `history` the Claude session already has. */
  private seen = 0;
  private readonly session: ClaudeSession;
  private transcript: object[] = []; // replayed when another surface opens
  private readonly surfaces = new Set<vscode.Webview>();
  private panel: vscode.WebviewPanel | undefined;
  private busy = false;
  private readonly past = new PastSessions();
  /** The past conversation on screen, if one was opened or restored. */
  private shown: Shown | undefined;
  /** Counts requests to show a conversation, so that only the newest one is drawn. */
  private showing = 0;
  private restoring: Promise<void> | undefined;
  private readonly settingsWatcher: vscode.Disposable;
  private readonly live: SessionTerminal | PanelTerminal;
  private readonly panelTerminal: PanelTerminal | undefined;
  /** Changes of side and of conversation happen one at a time, so that the two sides never overlap. */
  private turns: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly monitor: TerminalMonitor,
    private readonly host: AgentHost
  ) {
    this.session = new ClaudeSession({
      sessionId: this.saved.id,
      onSessionId: (id) => void context.workspaceState.update(SESSION, id ? { ...this.saved, id } : undefined)
    });
    const closed = (was: LiveTerminal) => {
      void this.inTurn(async () => {
        this.postSide();
        if (!this.busy) await this.adopt(was);
      }).catch((err) => this.fail(err));
    };
    // The terminal inside the panel, unless the person prefers VS Code's own or its library cannot be loaded.
    const inPanel = vscode.workspace.getConfiguration("devtool").get<string>("ai.terminal") !== "window";
    const library = inPanel ? loadPty(vscode.env?.appRoot) : undefined;
    this.panelTerminal = library
      ? new PanelTerminal(library, {
          output: (data, reset) => {
            for (const surface of this.surfaces) void surface.postMessage({ type: "pty", data, reset });
          },
          closed
        })
      : undefined;
    this.live = this.panelTerminal ?? new SessionTerminal(context.workspaceState, closed);
    // Changing a path or adding an agent in Settings updates the list in every open chat.
    this.settingsWatcher = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("devtool.claude")) {
        for (const surface of this.surfaces) void surface.postMessage({ type: "folderChanged" });
      }
      if (!e.affectsConfiguration("devtool.ai")) return;
      for (const surface of this.surfaces) void surface.postMessage({ type: "agents", agents: this.agentList() });
    });
  }

  private get saved(): SavedSession {
    return this.context.workspaceState.get<SavedSession>(SESSION, {});
  }

  private agentList() {
    return agents().map((a) => ({
      id: a.id,
      label: a.label,
      custom: !!a.custom,
      missing: a.kind !== "api" && !findAgent(a)
    }));
  }

  private fullConfirmed = false;
  private get verbose(): boolean {
    return this.context.globalState.get<boolean>("devtool.ai.verbose", false);
  }
  private output: vscode.LogOutputChannel | undefined;

  private log(line: string): void {
    this.output ??= vscode.window.createOutputChannel("Dev Chat", { log: true });
    this.output.info(line);
  }

  async resolveWebviewView(view: vscode.WebviewView): Promise<void> {
    await this.attach(view.webview);
    view.onDidDispose(() => {
      this.past.cancel(view.webview);
      this.surfaces.delete(view.webview);
    });
  }

  private async attach(webview: vscode.Webview): Promise<void> {
    const { buildChatHtml } = await import("../ai/chatHtml");
    const media = this.panelTerminal ? vscode.Uri.joinPath(this.context.extensionUri, "dist", "media") : undefined;
    webview.options = { enableScripts: true, localResourceRoots: media ? [media] : [] };
    webview.onDidReceiveMessage((m: ChatMessage) => void this.onMessage(webview, m));
    const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media!, name)).toString();
    const assets = media
      ? {
          scripts: [file("xterm.js"), file("addon-fit.js")],
          style: file("xterm.css"),
          cspSource: webview.cspSource
        }
      : undefined;
    webview.html = buildChatHtml(randomBytes(16).toString("base64"), assets);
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
      this.past.cancel(webview);
      this.surfaces.delete(webview);
      this.panel = undefined;
    });
    await this.attach(webview);
    // Moves the active editor, which is the new panel, into its own window.
    await vscode.commands.executeCommand("workbench.action.moveEditorToNewWindow");
  }

  dispose(): void {
    this.settingsWatcher.dispose();
    this.live.dispose();
    this.session.dispose(); // first, and before returning: no CLI is left running when the extension closes
    this.abort?.abort();
    this.output?.dispose();
    this.panel?.dispose();
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.turns.then(work);
    this.turns = result.catch(() => undefined);
    return result;
  }

  private sideMessage() {
    const live = this.live.saved;
    const embedded = !!this.panelTerminal;
    return { type: "side", side: live?.side ?? ("chat" as Side), open: !!live, embedded };
  }

  private postSide(): void {
    for (const surface of this.surfaces) void surface.postMessage(this.sideMessage());
  }

  // Draws what was said in the terminal, and makes that session the one the next chat message continues.
  private async adopt(was: LiveTerminal): Promise<void> {
    let file = await this.past.find(was.id);
    if (!file) return; // nothing was said in it
    // Some CLI versions carry a resumed session on under a new id.
    file = (await continuedIn(file, was.since)) ?? file;
    if (file.id === was.id && file.modified === was.read) return;
    await this.show(file);
    if (this.live.saved?.id === was.id) this.live.update({ id: file.id, read: file.modified });
  }

  // The switch to the terminal: the chat's CLI process ends, then one terminal runs the same session.
  private async toTerminal(mode: Mode, text: string, kinds: string[]): Promise<void> {
    if (this.busy) {
      void vscode.window.showInformationMessage("A reply is still running. Press Stop, then switch to the terminal.");
      return;
    }
    if (this.shown?.readOnly) {
      void vscode.window.showInformationMessage(`${this.shown.readOnly} Press New to start another.`);
      return;
    }
    const state = await this.live.find();
    if (state === "detached") return this.detached();
    const open = state === "open" ? this.live.saved : undefined;
    const reuse = open && !open.exited && open.mode === mode;
    if (!reuse && mode === "full" && !(await this.confirmFull())) return;
    if (reuse) {
      await this.session.end();
      this.live.show(text);
      this.live.update({ side: "terminal" });
      this.postSide();
      return;
    }
    const prompt = text ? buildPrompt(text, await collect(kinds, this.monitor), referenceFolders()) : undefined;
    await this.session.end();
    let id = open?.id ?? this.session.sessionId;
    const file = id ? await this.past.find(id) : undefined;
    const isNew = !file;
    if (!id || isNew) id = randomUUID();
    // A session that was never written, or has been removed, is not one the chat can resume.
    if (isNew) this.session.reset();
    const own = this.saved.cwd;
    const cwd = own && (await isDirectory(own)) ? own : agentCwd(agentById("claude"));
    if (mode !== "read" && !cwd) throw new Error("Open a folder before letting an agent edit files.");
    const run = await this.host.claudeSession(mode, { id, isNew }, prompt);
    const live = { id, mode, side: "terminal" as Side, since: Date.now(), read: file?.modified ?? 0 };
    if (open?.exited && open.mode === mode) {
      this.live.update(live);
      this.live.restart(run.command);
    } else {
      if (open) await this.live.close();
      const name = `Agent: ${run.label} (${id.slice(0, 8)})`;
      await this.live.start({ name, cwd, env: run.env }, run.command, live);
    }
    this.postSide();
  }

  private async toChat(): Promise<void> {
    await this.live.find();
    const live = this.live.saved;
    if (!live) return this.postSide();
    this.live.update({ side: "chat" });
    this.postSide();
    await this.adopt(live);
  }

  private detached(): void {
    void vscode.window.showWarningMessage(
      "The terminal from before the reload is still running this conversation, and VS Code has not shown it again yet. Try again in a moment, or close it."
    );
  }

  /**
   * Ends the terminal before the chat writes or moves to another conversation. Asks first when the terminal is the
   * live side. False means that nothing may be changed.
   */
  private async leaveTerminal(question: string): Promise<boolean> {
    const state = await this.live.find();
    if (state === "detached") {
      this.detached();
      return false;
    }
    if (state === "none") return true;
    if (this.live.saved?.side === "terminal") {
      const close = "Close terminal";
      const choice = await vscode.window.showWarningMessage(question, { modal: true }, close);
      if (choice !== close) return false;
    }
    await this.live.close();
    this.postSide();
    return true;
  }

  // Sends from the chat. Claude Code's session has one writer, so its terminal is closed and read first.
  private async deliver(agentId: AgentId, mode: Mode, text: string, kinds: string[], extra: Attachment[] = []) {
    const { reply } = await this.inTurn(async () => {
      const agent = agentById(agentId);
      if (agent.kind === "cli" && agent.cli === "claude") {
        await this.live.find();
        const live = this.live.saved;
        if (!(await this.leaveTerminal("The conversation is live in the terminal. Close it and send from the chat?")))
          return { reply: undefined };
        if (live) await this.adopt(live);
      }
      // Wrapped, so that the next change of side does not wait for the whole reply.
      return { reply: this.send(agentId, mode, text, kinds, extra) };
    });
    await reply;
  }

  // Shows an error in the chat, and offers the set-up when the agent's program is missing.
  private fail(err: unknown): void {
    this.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
    if (err instanceof AgentNotFound) {
      void vscode.window
        .showErrorMessage(`Dev Tool: ${err.message}`, "Set up chat agents")
        .then((choice) => (choice ? configureAgents() : undefined));
    }
  }

  // "Fix with Dev Chat": opens the chat, sends the error with its analysis, and lets the agent work on it.
  async fixIssue(issue: Issue): Promise<void> {
    if (this.busy) {
      const stop = "Stop and fix";
      const choice = await vscode.window.showWarningMessage(
        "Dev Chat is still answering. Stop it and fix this error instead?",
        { modal: true },
        stop
      );
      if (choice !== stop) return;
    }
    const analysis = analyse(issue.run.output, issue.finding);
    const agent = this.context.globalState.get<AgentId>("devtool.ai.agent", "claude");
    const mode = fixMode(config().get("terminal.fixMode"));
    const request = fixRequest(mode, describe(issue, analysis));
    const output: Attachment = {
      title: `Output of "${issue.run.command}" in ${issue.session.name}`,
      body: `$ ${issue.run.command}\n${issue.run.output}`
    };
    await vscode.commands.executeCommand("devtool.chat.focus");
    void this.deliver(agent, mode, request, [], [output]).catch((err) => this.fail(err));
  }

  private emit(message: object): void {
    this.transcript.push(message);
    // Verbose entries have their own limit, so that a long run does not push the conversation out.
    const isRaw = (m: object) => (m as { type?: string }).type === "raw";
    if (isRaw(message) && this.transcript.filter(isRaw).length > 500) {
      this.transcript.splice(this.transcript.findIndex(isRaw), 1);
    }
    if (this.transcript.length > 2000) this.transcript.splice(0, 500);
    for (const surface of this.surfaces) void surface.postMessage(message);
  }

  // Shows a session from disk and makes it the conversation the next message continues.
  private async show(file: SessionFile, unlessUsed = false): Promise<void> {
    const turn = ++this.showing;
    const transcript: Transcript = await loadTranscript(file.file);
    const cwd = transcript.cwd;
    const there = !!cwd && (await isDirectory(cwd));
    // Something newer was asked for, or the person has started talking while the file was read.
    if (turn !== this.showing || (unlessUsed && this.transcript.length)) return;
    this.abort?.abort();
    this.abort = undefined;
    this.busy = false;
    this.history = [];
    this.seen = 0;
    let readOnly: string | undefined;
    if (there) {
      const folders = this.saved.id === file.id ? this.saved.folders : undefined;
      await this.context.workspaceState.update(SESSION, { id: file.id, cwd, folders });
      this.session.resume(file.id);
    } else {
      readOnly = cwd
        ? `Read only: the folder this conversation ran in no longer exists (${cwd}).`
        : "Read only: this session does not say which folder it ran in.";
      this.session.reset();
    }
    const from = Math.max(0, transcript.items.length - PAGE);
    this.shown = { title: transcript.title, cwd, items: transcript.items, from, readOnly, session: file.id };
    this.transcript = [historyMessage(this.shown)];
    this.replay();
  }

  private replay(): void {
    for (const surface of this.surfaces) {
      for (const message of this.transcript) void surface.postMessage(message);
    }
  }

  /**
   * Reads the current conversation from disk again and draws it, for example after it was continued in a
   * terminal. The CLI process is ended first, so that the next message resumes with everything in the file.
   */
  async reloadSession(): Promise<boolean> {
    const id = this.session.sessionId;
    const file = id ? await this.past.find(id) : undefined;
    if (!file) return false;
    await this.session.end();
    await this.show(file);
    return true;
  }

  // After a restart the chat shows the conversation that the next message continues.
  private restore(): Promise<void> {
    return (this.restoring ??= (async () => {
      const id = this.session.sessionId;
      if (!id || this.transcript.length) return;
      try {
        const file = await this.past.find(id);
        if (file && this.session.sessionId === id) await this.show(file, true);
      } catch (err) {
        this.log(`Could not show the earlier conversation: ${err instanceof Error ? err.message : err}`);
      }
    })());
  }

  private async openPast(id: unknown): Promise<void> {
    if (!this.past.has(id)) return;
    if (!(await this.leaveTerminal("Close the terminal and open the other conversation?"))) return;
    const file = await this.past.find(id);
    if (!file) throw new Error("That session is no longer there.");
    await this.show(file);
    // Only Claude Code can continue it.
    await this.context.globalState.update("devtool.ai.agent", "claude");
    for (const surface of this.surfaces)
      void surface.postMessage({ type: "agents", agents: this.agentList(), selected: "claude" });
  }

  private showEarlier(): void {
    const at = this.transcript.findIndex((m) => (m as { type?: string }).type === "history");
    if (!this.shown || !this.shown.from || at < 0) return;
    this.shown.from = Math.max(0, this.shown.from - PAGE);
    this.transcript[at] = { ...historyMessage(this.shown), keep: true };
    this.replay();
  }

  private async onMessage(webview: vscode.Webview, m: ChatMessage): Promise<void> {
    const agent = agentById(m.agent ?? undefined).id;
    try {
      if (m.type === "ready") {
        await webview.postMessage({
          type: "init",
          agent: agentById(this.context.globalState.get<string>("devtool.ai.agent", "claude")).id,
          agents: this.agentList(),
          verbose: this.verbose
        });
        await this.restore();
        for (const message of this.transcript) await webview.postMessage(message);
        await this.live.find();
        await webview.postMessage(this.sideMessage());
        // Posted and joined with nothing in between, so that no output is lost or drawn twice.
        const screen = this.panelTerminal?.screen;
        if (screen) void webview.postMessage({ type: "pty", data: screen, reset: true });
        this.surfaces.add(webview);
      } else if (m.type === "ptyInput") {
        this.panelTerminal?.input(m.data);
      } else if (m.type === "ptyResize") {
        this.panelTerminal?.resize(m.cols, m.rows);
      } else if (m.type === "agent") {
        await this.context.globalState.update("devtool.ai.agent", agent);
      } else if (m.type === "verbose") {
        await this.context.globalState.update("devtool.ai.verbose", m.on === true);
        for (const surface of this.surfaces) void surface.postMessage({ type: "verbose", on: m.on === true });
      } else if (m.type === "configure") {
        await configureAgents();
      } else if (m.type === "popout") {
        await this.popOut();
      } else if (m.type === "stop") {
        this.abort?.abort();
      } else if (m.type === "clear") {
        await this.inTurn(async () => {
          if (!(await this.leaveTerminal("Close the terminal and start a new conversation?"))) return;
          this.abort?.abort();
          this.abort = undefined;
          this.busy = false;
          this.history = [];
          this.seen = 0;
          this.session.reset();
          this.showing++;
          this.shown = undefined;
          this.transcript = [];
          for (const surface of this.surfaces) void surface.postMessage({ type: "cleared" });
        });
      } else if (m.type === "history") {
        await this.past.list(webview, { seq: Number(m.seq), query: String(m.query ?? ""), all: m.all === true });
      } else if (m.type === "historyClose") {
        this.past.cancel(webview);
      } else if (m.type === "openSession") {
        await this.inTurn(() => this.openPast(m.id));
      } else if (m.type === "earlier") {
        this.showEarlier();
      } else if (m.type === "chooseFolder") {
        await this.past.chooseFolder();
      } else if (m.type === "open" && m.file) {
        await this.openFile(m.file);
      } else if (m.type === "claudeFolder") {
        await vscode.commands.executeCommand("devtool.claude.manage");
      } else if (m.type === "commands") {
        // Project commands are those of the folder Claude Code runs in. Only names are sent to the page.
        const cwd = this.saved.cwd ?? agentCwd(agentById("claude"));
        await webview.postMessage({ type: "commands", items: slashNames(claudeUserFolders(cwd)) });
      } else if (m.type === "review") {
        await vscode.commands.executeCommand("workbench.view.scm");
      } else if (m.type === "fix") {
        const kinds = m.context?.length ? m.context : ["terminal", "problems"];
        const request = m.text || "Find the cause of this problem and fix it.";
        const prompt = buildPrompt(request, await collect(kinds, this.monitor), referenceFolders());
        await this.host.terminal(agent, { typed: "", prompt }, true);
      } else if (m.type === "chat") {
        await this.inTurn(() => this.toChat());
      } else if (m.type === "terminal" && agent === "claude") {
        // Claude Code continues this conversation in its terminal. The other agents open their own.
        const mode = m.mode === "full" || m.mode === "auto" ? m.mode : "read";
        await this.inTurn(() => this.toTerminal(mode, m.text ?? "", m.context ?? []));
      } else if (m.type === "terminal") {
        const text = m.text ?? "";
        const prompt = text ? buildPrompt(text, await collect(m.context ?? [], this.monitor), referenceFolders()) : "";
        await this.host.terminal(agent, text ? { typed: text, prompt } : undefined);
      } else if (m.type === "send" && m.text) {
        // A custom agent runs the command the person defined, so the mode does not apply to it.
        const mode = agentById(agent).custom ? "read" : m.mode === "full" || m.mode === "auto" ? m.mode : "read";
        if (mode === "full" && !(await this.confirmFull())) {
          this.emit({ type: "error", message: "Full access was not confirmed. Nothing was sent." });
        } else await this.deliver(agent, mode, m.text, m.context ?? []);
      }
    } catch (err) {
      this.fail(err);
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

  // One message to the running Claude session: the new text, what is attached to it, and only what that
  // session has not seen yet.
  private async ask(
    launch: Launch,
    text: string,
    attachments: Attachment[],
    signal: AbortSignal,
    parser: ReturnType<typeof createParser>,
    handle: (event: AgentEvent) => void,
    watch: RunWatch
  ): Promise<void> {
    const fresh = !this.session.sessionId;
    const folders = JSON.stringify(referenceFolders());
    const tellFolders = fresh || this.saved.folders !== folders;
    const missed = this.history.slice(fresh ? 0 : this.seen);
    // A slash command such as /usage only works as the whole message.
    const command = text.trim().startsWith("/") && !attachments.some((a) => a.body.trim());
    const request = missed.length
      ? ["Earlier in this chat:", ...missed, `User: ${text}`].join("\n\n").slice(-30000)
      : text;
    const message = command ? text.trim() : buildPrompt(request, attachments, tellFolders ? referenceFolders() : []);
    await this.session.send(launch, {
      text: message,
      signal,
      watch,
      onLine: (line) => parser.push(`${line}\n`).forEach(handle),
      onSent: () => {
        if (command) return;
        this.seen = this.history.length;
        void this.context.workspaceState.update(SESSION, { id: this.session.sessionId, folders });
      }
    });
  }

  private async send(
    agentId: AgentId,
    mode: Mode,
    text: string,
    kinds: string[],
    extra: Attachment[] = []
  ): Promise<void> {
    const agent = agentById(agentId);
    if (this.shown?.readOnly) {
      this.emit({ type: "error", message: `${this.shown.readOnly} Press New to start another.` });
      return;
    }
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    this.busy = true;
    this.emit({ type: "user", text, agent: agent.id });
    const request = [...this.history, `User: ${text}`].join("\n\n").slice(-30000);
    let answer = "";
    let errors = "";
    let heard: () => void = () => undefined;
    // Verbose mode shows the traffic in the chat and keeps a copy under Output > Dev Chat.
    const traffic = this.verbose ? new Traffic() : undefined;
    const show = (entries: TrafficEntry[]) => {
      if (this.abort !== abort) return;
      for (const entry of entries) {
        this.log(`[${entry.part}] ${entry.full ?? entry.body}`);
        this.emit({ type: "raw", entry });
      }
    };
    const raw = traffic
      ? (part: RawPart, text: string, repeatInit?: boolean) => show(traffic.push(part, text, repeatInit))
      : undefined;
    const watch = { log: (line: string) => this.log(line), stderr: (soFar: string) => void (errors = soFar), raw };
    const handle = (event: AgentEvent) => {
      if (this.abort !== abort) return;
      // The start-up event says nothing about an answer being on its way.
      if (event.kind !== "meta") heard();
      if (event.kind === "text") answer += event.text;
      this.emit({ type: "event", event });
    };
    const quietSeconds = limit("ai.quietSeconds");
    const quiet = () => {
      if (this.abort !== abort || abort.signal.aborted) return;
      this.log(`Nothing from ${agent.label} after ${quietSeconds} seconds.`);
      this.emit({ type: "notice", message: quietMessage(agent.label, errors, quietSeconds) });
    };
    const run = async () => {
      const attachments = [...(await collect(kinds, this.monitor)), ...extra];
      // Claude Code keeps the conversation itself. Everything else is given the chat so far each time.
      const keepsContext = agent.kind === "cli" && agent.cli === "claude";
      const prompt = keepsContext ? "" : buildPrompt(request, attachments, referenceFolders());
      if (agent.kind === "api") {
        const { streamApi } = await import("../ai/api");
        const provider = config().get<"anthropic" | "openai">("ai.api.provider", "anthropic");
        const model = config().get<string>("ai.api.model", "");
        if (!model) throw new Error("Set devtool.ai.api.model in Settings first.");
        const apiKey = (await this.context.secrets.get(`devtool.ai.key.${provider}`)) ?? "";
        const baseUrl = config().get<string>("ai.api.baseUrl", "");
        await streamApi(
          { provider, model, apiKey, baseUrl, prompt },
          (t) => handle({ kind: "text", text: t }),
          abort.signal,
          raw
        );
      } else {
        const { runCli } = await import("../ai/runCli");
        const command = agentCommand(agent);
        // A conversation opened from the list runs where it was started, or the CLI cannot find it.
        const own = agent.kind === "cli" && agent.cli === "claude" ? this.saved.cwd : undefined;
        const cwd = own && (await isDirectory(own)) ? own : agentCwd(agent);
        if (mode !== "read" && !cwd) throw new Error("Open a folder before letting an agent edit files.");
        const env = agentEnv(agent);
        if (agent.custom) {
          const def = agent.custom;
          let promptFile: string | undefined;
          if (def.prompt === "file") {
            const dir = this.host.storagePath("context");
            await fs.rm(dir, { recursive: true, force: true });
            await fs.mkdir(dir, { recursive: true });
            promptFile = this.host.storagePath("context", `prompt-${Date.now()}.md`);
            await fs.writeFile(promptFile, prompt, { encoding: "utf8", mode: 0o600 });
            raw?.("stdin", `(written to ${promptFile})\n${prompt}`);
          }
          const parser = createParser(def.output);
          const onData = (chunk: string) => parser.push(chunk).forEach(handle);
          const args = fillArgs(def.args, { promptFile, workspace: cwd });
          await runCli(command, args, cwd, def.prompt === "stdin" ? prompt : "", onData, abort.signal, env, watch);
          parser.end().forEach(handle);
        } else if (keepsContext) {
          const tools = await this.host.tools("claude", mode);
          const launch = {
            executable: command,
            args: [...chatArgs("claude", referenceFolders(), mode), ...tools.args, ...extraArgs(agent)],
            cwd,
            env: { ...env, ...tools.env },
            extra: tools.config
          };
          const parser = createParser("claude");
          const ask = () => this.ask(launch, text, attachments, abort.signal, parser, handle, watch);
          try {
            await ask();
          } catch (err) {
            if (!(err instanceof SessionNotFound)) throw err;
            handle({ kind: "error", message: `${err.message} Starting a new one.` });
            await ask();
          }
        } else {
          const cli = agent.cli as CliId;
          const parser = createParser(cli);
          const onData = (chunk: string) => parser.push(chunk).forEach(handle);
          const tools = await this.host.tools(cli, mode);
          const args = [...chatArgs(cli, referenceFolders(), mode)];
          // Codex reads the prompt from "-", which has to stay last.
          args.splice(cli === "codex" ? args.length - 1 : args.length, 0, ...tools.args, ...extraArgs(agent));
          await runCli(command, args, cwd, prompt, onData, abort.signal, { ...env, ...tools.env }, watch);
          parser.end().forEach(handle);
        }
      }
    };
    const runSeconds = limit("ai.runTimeoutSeconds");
    let outOfTime = false;
    const deadline = runSeconds
      ? setTimeout(() => {
          outOfTime = true;
          abort.abort();
        }, runSeconds * 1000)
      : undefined;
    try {
      await watchQuiet(quietSeconds * 1000, quiet, (stopWaiting) => {
        heard = stopWaiting;
        return run();
      });
      show(traffic?.flush() ?? []);
      if (this.abort !== abort) return;
      // The Claude session has this exchange. It is still behind if a slash command went without the chat so far.
      const upToDate = agent.kind === "cli" && agent.cli === "claude" && this.seen === this.history.length;
      this.history.push(`User: ${text}`, `Assistant: ${answer}`);
      if (upToDate) this.seen = this.history.length;
      this.emit({ type: "done", review: mode !== "read" && agent.kind === "cli" });
    } catch (err) {
      show(traffic?.flush() ?? []);
      if (this.abort !== abort) return;
      const late = `Stopped after ${runSeconds} seconds (devtool.ai.runTimeoutSeconds).`;
      if (abort.signal.aborted) this.emit({ type: "done", note: outOfTime ? late : "Stopped." });
      else throw err;
    } finally {
      clearTimeout(deadline);
      if (this.abort === abort) this.busy = false;
    }
  }
}

export function registerHarness(context: vscode.ExtensionContext): { reloadSession(): Promise<boolean> } {
  const monitor = new TerminalMonitor();
  const connections = new Connections(context);
  const host = new AgentHost(context, connections);
  const chat = new ChatView(context, monitor, host);
  const issues = new IssuesPanel(context, monitor, (issue) => chat.fixIssue(issue));

  // A tree row, a run or nothing: the issue to act on is the node itself, or the first error of the latest run.
  const issueFrom = (node?: Issue | Run | Session): Issue | undefined => {
    if (node && "finding" in node) return node;
    const run = node && "findings" in node ? node : monitor.latestProblem();
    const session = run && monitor.all().find((s) => s.runs.includes(run));
    const finding = run?.findings.find((f) => f.severity === "error") ?? run?.findings[0];
    return run && session && finding ? { session, run, finding } : undefined;
  };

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
    issues,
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
    vscode.commands.registerCommand("devtool.terminal.clearTerminal", (session?: Session) => monitor.clear(session)),
    vscode.commands.registerCommand("devtool.terminal.open", () => issues.show()),
    vscode.commands.registerCommand("devtool.terminal.analyse", (issue?: Issue) => issues.show(issueFrom(issue))),
    vscode.commands.registerCommand("devtool.terminal.fixWithChat", (node?: Issue | Run) => {
      const issue = issueFrom(node);
      if (!issue) {
        void vscode.window.showInformationMessage("No terminal error captured yet.");
        return;
      }
      return chat
        .fixIssue(issue)
        .catch((e) => void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : e}`));
    }),
    vscode.commands.registerCommand("devtool.ai.configure", () => configureAgents()),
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
  return { reloadSession: () => chat.reloadSession() };
}
