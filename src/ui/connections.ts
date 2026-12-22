// Saved SSH hosts, databases and service tokens. Details stay in VS Code storage, secrets in secret storage.
import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { DbConnection, dbCommand, isToken, SshConnection, sshArgs } from "../mcp/validate";
import { isSafePath } from "../ai/agents";
import { expandPath } from "../ai/locate";
import { buildConnectionsHtml } from "./connectionsHtml";
import { dbFromForm, serviceFromForm, SERVICES, sshFromForm } from "./connectionsForm";
import {
  installHint,
  renderCommand,
  REQUIREMENTS_URL,
  TOOL_IDS,
  TOOL_INFO,
  ToolId,
  toolsNeeded
} from "../mcp/requirements";
import { findProgram, findTool, locateEnv, MissingTool, setting, toolProgram } from "./programs";

type Item = { type: "ssh"; c: SshConnection } | { type: "db"; c: DbConnection };
type Kind = "ssh" | "db" | "service";

interface Message {
  type: string;
  kind?: Kind;
  name?: string;
  original?: string;
  values?: Record<string, string>;
  tool?: ToolId;
}

// Lets the person pick a program that is installed in an unusual place, and remembers it in Settings.
async function locateTool(tool: ToolId): Promise<boolean> {
  const info = TOOL_INFO[tool];
  const picked = await vscode.window.showOpenDialog({
    canSelectMany: false,
    title: `Locate ${info.label}`,
    openLabel: "Use this program"
  });
  if (!picked?.[0]) return false;
  await vscode.workspace
    .getConfiguration("devtool")
    .update(info.setting, picked[0].fsPath, vscode.ConfigurationTarget.Global);
  return true;
}

const openHelp = () => vscode.env.openExternal(vscode.Uri.parse(REQUIREMENTS_URL));

const report = (e: unknown) => {
  if (e instanceof vscode.CancellationError) return;
  if (e instanceof MissingTool) {
    const tool = e.tool;
    void vscode.window
      .showErrorMessage(`Dev Tool: ${e.message}`, "Locate...", "How to install")
      .then((choice) => (choice === "Locate..." ? locateTool(tool) : choice ? openHelp() : undefined));
    return;
  }
  void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : String(e)}`);
};

export class Connections implements vscode.TreeDataProvider<Item> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private panel: vscode.WebviewPanel | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {}

  ssh = () => this.context.globalState.get<SshConnection[]>("devtool.ssh", []);
  db = () => this.context.globalState.get<DbConnection[]>("devtool.db", []);

  getTreeItem({ type, c }: Item): vscode.TreeItem {
    const item = new vscode.TreeItem(c.name);
    item.iconPath = new vscode.ThemeIcon(type === "ssh" ? "remote" : "database");
    item.description = type === "ssh" ? (c as SshConnection).host : (c as DbConnection).kind;
    item.contextValue = "devtool.connection";
    item.command = { command: "devtool.conn.open", title: "Open", arguments: [{ type, c }] };
    return item;
  }

  getChildren(node?: Item): Item[] {
    if (node) return [];
    return [...this.ssh().map((c): Item => ({ type: "ssh", c })), ...this.db().map((c): Item => ({ type: "db", c }))];
  }

  private find(kind: Kind | undefined, name: string): Item | undefined {
    if (kind === "ssh") {
      const c = this.ssh().find((x) => x.name === name);
      return c && { type: "ssh", c };
    }
    const c = kind === "db" ? this.db().find((x) => x.name === name) : undefined;
    return c && { type: "db", c };
  }

  private async services() {
    const config = vscode.workspace.getConfiguration("devtool");
    return Promise.all(
      SERVICES.map(async (service) => ({
        service,
        hasToken: !!(await this.context.secrets.get(`devtool.token.${service}`)),
        url: service === "github" ? undefined : config.get<string>(`${service}.url`, ""),
        email: service === "jira" ? config.get<string>("jira.email", "") : undefined
      }))
    );
  }

  // Passwords and tokens stay here: the page only learns whether one is saved.
  private async post(): Promise<void> {
    const db = await Promise.all(
      this.db().map(async (c) => ({ ...c, hasSecret: !!(await this.context.secrets.get(`devtool.db.${c.name}`)) }))
    );
    const data = { ssh: this.ssh(), db, services: await this.services(), tools: this.requirements() };
    await this.panel?.webview.postMessage({ type: "state", data });
  }

  // Which client programs exist on this computer, and which of them the saved connections need.
  private requirements() {
    const needed = new Set(toolsNeeded(this.ssh(), this.db()));
    const customSsh = setting("ssh.command");
    return TOOL_IDS.map((id) => {
      const info = TOOL_INFO[id];
      const found = findTool(id);
      return {
        id,
        label: info.label,
        use: info.use,
        setting: `devtool.${info.setting}`,
        found: !!found,
        path: found?.path,
        needed: needed.has(id),
        // A custom SSH command replaces ssh for Connect, so only the agents' ssh_run still needs OpenSSH.
        note: id === "ssh" && customSsh ? `Connect uses your command: ${customSsh}` : undefined,
        hint: found ? "" : installHint(id, process.platform)
      };
    });
  }

  private reminded = false;

  // Asked from the start: when saved connections need a program that is not installed, say so once.
  private remind(): void {
    if (this.reminded) return;
    const missing = toolsNeeded(this.ssh(), this.db()).filter(
      (id) => !findTool(id) && !(id === "ssh" && setting("ssh.command"))
    );
    if (!missing.length) return;
    this.reminded = true;
    const names = missing.map((id) => TOOL_INFO[id].label).join(", ");
    void vscode.window
      .showWarningMessage(
        `Dev Tool: your saved connections need ${names}, which was not found on this computer.`,
        "Show how",
        "Not now"
      )
      .then((choice) => (choice === "Show how" ? this.show() : undefined));
  }

  private refresh(): void {
    this.changed.fire();
    void this.post();
  }

  // Opens the Connections page, with the form for one kind of connection when asked.
  show(kind?: Kind): void {
    const openForm = () => {
      if (kind) void this.panel?.webview.postMessage({ type: "form", kind });
    };
    if (this.panel) {
      this.panel.reveal();
      openForm();
      return;
    }
    const panel = vscode.window.createWebviewPanel("devtool.connectionsPage", "Connections", vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [],
      retainContextWhenHidden: true
    });
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "media", "icon.svg");
    panel.onDidDispose(() => (this.panel = undefined));
    panel.webview.onDidReceiveMessage((msg: Message) => {
      if (msg.type === "ready") void this.post().then(openForm, report);
      else this.handle(msg).catch(report);
    });
    panel.webview.html = buildConnectionsHtml(randomBytes(16).toString("hex"));
  }

  private async handle(msg: Message): Promise<void> {
    if (msg.type === "save") return this.saveForm(msg);
    if (msg.type === "remove") return this.confirmRemove(msg.kind, msg.name ?? "");
    if (msg.type === "recheck") return this.post();
    if (msg.type === "help") return void (await openHelp());
    if (msg.type === "settings") {
      return void (await vscode.commands.executeCommand("workbench.action.openSettings", "devtool.ssh devtool.db"));
    }
    if (msg.type === "locate" && msg.tool && TOOL_IDS.includes(msg.tool)) {
      if (await locateTool(msg.tool)) await this.post();
      return;
    }
    const item = msg.type === "open" ? this.find(msg.kind, msg.name ?? "") : undefined;
    if (item) await this.open(item);
  }

  private async confirmRemove(kind: Kind | undefined, name: string): Promise<void> {
    const item = this.find(kind, name);
    const service = kind === "service" ? SERVICES.find((s) => s === name) : undefined;
    if (!item && !service) return;
    const what = service ? `Remove the saved ${service} token?` : `Delete the connection "${name}"?`;
    const yes = service ? "Remove" : "Delete";
    if ((await vscode.window.showWarningMessage(what, { modal: true }, yes)) !== yes) return;
    if (item) return this.remove(item);
    await this.context.secrets.delete(`devtool.token.${service}`);
    this.refresh();
  }

  private async saveForm(msg: Message): Promise<void> {
    const values = msg.values ?? {};
    const invalid = async (errors: Record<string, string>) => {
      await this.panel?.webview.postMessage({ type: "invalid", errors });
    };
    if (msg.kind === "service") {
      const hasToken = !!(await this.context.secrets.get(`devtool.token.${values.service}`));
      const r = serviceFromForm(values, hasToken);
      if (!r.ok) return invalid(r.errors);
      const { service, token, url, email } = r.value;
      const config = vscode.workspace.getConfiguration("devtool");
      if (url !== undefined) await config.update(`${service}.url`, url, vscode.ConfigurationTarget.Global);
      if (email !== undefined) await config.update("jira.email", email, vscode.ConfigurationTarget.Global);
      if (token) await this.context.secrets.store(`devtool.token.${service}`, token);
    } else if (msg.kind === "ssh") {
      const taken = this.ssh().map((x) => x.name);
      const r = sshFromForm(values, taken, msg.original, isSafePath);
      if (!r.ok) return invalid(r.errors);
      await this.save("devtool.ssh", r.value, msg.original);
    } else {
      const taken = this.db().map((x) => x.name);
      const r = dbFromForm(values, taken, msg.original);
      if (!r.ok) return invalid(r.errors);
      const oldKey = `devtool.db.${msg.original ?? r.value.name}`;
      const password = values.password || (msg.original ? await this.context.secrets.get(oldKey) : undefined);
      if (msg.original && msg.original !== r.value.name) await this.context.secrets.delete(oldKey);
      const key = `devtool.db.${r.value.name}`;
      if (password && r.value.kind !== "sqlite") await this.context.secrets.store(key, password);
      else await this.context.secrets.delete(key);
      await this.save("devtool.db", r.value, msg.original);
    }
    this.refresh();
    await this.panel?.webview.postMessage({ type: "saved", message: "Saved." });
  }

  // An edit replaces the entry under its old name and keeps its place in the list.
  private async save(key: "devtool.ssh" | "devtool.db", item: { name: string }, original?: string): Promise<void> {
    const list = this.context.globalState.get<{ name: string }[]>(key, []);
    const at = list.findIndex((c) => c.name === (original ?? item.name));
    const next = at < 0 ? [...list, item] : list.map((c, i) => (i === at ? item : c));
    await this.context.globalState.update(key, next);
  }

  // Starts the person's SSH client in a terminal. Without a shell in between, a program path with spaces is safe.
  private connect(c: SshConnection): void {
    const home = locateEnv().home;
    const key = c.identityFile ? expandPath(c.identityFile, { env: process.env, home }) : undefined;
    if (key && !isSafePath(key)) throw new Error("Invalid key file path.");
    const name = `SSH: ${c.name}`;
    const template = setting("ssh.command");
    if (template) {
      sshArgs(c); // checks the host and user
      const target = c.user ? `${c.user}@${c.host}` : c.host;
      const { file, args } = renderCommand(template, {
        target,
        host: c.host,
        user: c.user ?? "",
        port: c.port ? String(Math.trunc(c.port)) : "",
        key: key ?? ""
      });
      const program = file.includes("/") || file.includes("\\") ? file : (findProgram(file)?.path ?? file);
      vscode.window.createTerminal({ name, shellPath: program, shellArgs: args }).show();
      return;
    }
    const { command, found } = toolProgram("ssh");
    const args = sshArgs({ ...c, identityFile: key });
    if (found.source === "path" && command === "ssh") {
      // An ordinary shell session, so the terminal watcher sees a failed connection too.
      const terminal = vscode.window.createTerminal({ name });
      terminal.show();
      const quote = (a: string) => (isToken(a) || /^[\w.-]+@[\w.-]+$/.test(a) || a.startsWith("-") ? a : `"${a}"`);
      terminal.sendText(["ssh", ...args.map(quote)].join(" "));
      return;
    }
    vscode.window.createTerminal({ name, shellPath: command, shellArgs: args }).show();
  }

  async open({ type, c }: Item): Promise<void> {
    if (type === "ssh") return this.connect(c as SshConnection);
    const { file, args } = dbCommand(c as DbConnection);
    const { command } = toolProgram(file as ToolId);
    const password = (await this.context.secrets.get(`devtool.db.${c.name}`)) ?? "";
    vscode.window
      .createTerminal({
        name: `DB: ${c.name}`,
        shellPath: command,
        shellArgs: args,
        env: { PGPASSWORD: password, MYSQL_PWD: password }
      })
      .show();
  }

  async remove({ type, c }: Item): Promise<void> {
    const key = type === "ssh" ? "devtool.ssh" : "devtool.db";
    await this.context.globalState.update(
      key,
      this.context.globalState.get<{ name: string }[]>(key, []).filter((x) => x.name !== c.name)
    );
    if (type === "db") await this.context.secrets.delete(`devtool.db.${c.name}`);
    this.refresh();
  }

  register(): vscode.Disposable[] {
    const reminder = setTimeout(() => this.remind(), 4000);
    return [
      { dispose: () => clearTimeout(reminder) },
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("devtool.ssh") || e.affectsConfiguration("devtool.db")) this.refresh();
      }),
      vscode.commands.registerCommand("devtool.conn.requirements", () => this.show()),
      vscode.window.registerTreeDataProvider("devtool.connections", this),
      vscode.commands.registerCommand("devtool.conn.manage", () => this.show()),
      vscode.commands.registerCommand("devtool.conn.addSsh", () => this.show("ssh")),
      vscode.commands.registerCommand("devtool.conn.addDb", () => this.show("db")),
      vscode.commands.registerCommand("devtool.tokens.set", () => this.show("service")),
      vscode.commands.registerCommand("devtool.conn.open", (item: Item) => this.open(item).catch(report)),
      vscode.commands.registerCommand("devtool.conn.remove", (item: Item) =>
        this.confirmRemove(item.type, item.c.name).catch(report)
      )
    ];
  }
}
