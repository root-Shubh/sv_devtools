// Saved SSH hosts, databases and service tokens. Details stay in VS Code storage, secrets in secret storage.
import * as vscode from "vscode";
import { DbConnection, dbCommand, isToken, SshConnection, sshArgs } from "../mcp/validate";
import { isSafePath } from "../ai/agents";

type Item = { type: "ssh"; c: SshConnection } | { type: "db"; c: DbConnection };

export class Connections implements vscode.TreeDataProvider<Item> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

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

  private async ask(title: string, optional = false, password = false): Promise<string> {
    const value = await vscode.window.showInputBox({ title, password, ignoreFocusOut: true });
    if (value === undefined || (!optional && !value.trim())) throw new vscode.CancellationError();
    return value.trim();
  }

  private async save(key: "devtool.ssh" | "devtool.db", item: { name: string }): Promise<void> {
    const list = this.context.globalState.get<{ name: string }[]>(key, []).filter((c) => c.name !== item.name);
    await this.context.globalState.update(key, [...list, item]);
    this.changed.fire();
  }

  async addSsh(): Promise<void> {
    const c: SshConnection = {
      name: await this.ask("Name for this server"),
      host: await this.ask("Host name or ~/.ssh/config alias"),
      user: (await this.ask("User (optional)", true)) || undefined,
      port: Number(await this.ask("Port (optional)", true)) || undefined,
      identityFile: (await this.ask("Key file path (optional)", true)) || undefined
    };
    sshArgs(c); // validates
    if (c.identityFile && !isSafePath(c.identityFile)) throw new Error("Invalid key file path.");
    await this.save("devtool.ssh", c);
  }

  async addDb(): Promise<void> {
    const picked = await vscode.window.showQuickPick(["postgres", "mysql", "sqlite"], { title: "Database type" });
    const kind = picked as DbConnection["kind"] | undefined;
    if (!kind) return;
    const c: DbConnection = { kind, name: await this.ask("Name for this database"), database: "" };
    c.database = await this.ask(kind === "sqlite" ? "Database file path" : "Database name");
    let password = "";
    if (kind !== "sqlite") {
      c.host = (await this.ask("Host (empty for localhost)", true)) || undefined;
      c.port = Number(await this.ask("Port (optional)", true)) || undefined;
      c.user = (await this.ask("User (a read-only account is safest)", true)) || undefined;
      password = await this.ask("Password (optional)", true, true);
    }
    dbCommand(c);
    if (password) await this.context.secrets.store(`devtool.db.${c.name}`, password);
    else await this.context.secrets.delete(`devtool.db.${c.name}`);
    await this.save("devtool.db", c);
  }

  // Opens an ordinary terminal for SSH, so the terminal watcher sees the session too.
  async open({ type, c }: Item): Promise<void> {
    if (type === "ssh") {
      const args = sshArgs(c);
      if (c.identityFile && !isSafePath(c.identityFile)) throw new Error("Invalid key file path.");
      const terminal = vscode.window.createTerminal({ name: `SSH: ${c.name}` });
      terminal.show();
      const quote = (a: string) => (isToken(a) || /^[\w.-]+@[\w.-]+$/.test(a) || a.startsWith("-") ? a : `"${a}"`);
      const command = ["ssh", ...args.map(quote)].join(" ");
      terminal.sendText(command);
      return;
    }
    const { file, args } = dbCommand(c);
    const password = (await this.context.secrets.get(`devtool.db.${c.name}`)) ?? "";
    vscode.window
      .createTerminal({
        name: `DB: ${c.name}`,
        shellPath: file,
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
    this.changed.fire();
  }

  register(): vscode.Disposable[] {
    const report = (e: unknown) => {
      if (e instanceof vscode.CancellationError) return;
      const message = e instanceof Error ? e.message : String(e);
      void vscode.window.showErrorMessage(`Dev Tool: ${message}`);
    };
    const run = (name: string, fn: (item: Item) => Promise<void>) => {
      return vscode.commands.registerCommand(name, (item: Item) => fn.call(this, item).catch(report));
    };
    return [
      vscode.window.registerTreeDataProvider("devtool.connections", this),
      run("devtool.conn.addSsh", this.addSsh),
      run("devtool.conn.addDb", this.addDb),
      run("devtool.conn.open", this.open),
      run("devtool.conn.remove", this.remove),
      vscode.commands.registerCommand("devtool.tokens.set", async () => {
        const service = await vscode.window.showQuickPick(["github", "gitlab", "jira"], { title: "Service" });
        if (!service) return;
        const token = await vscode.window.showInputBox({
          title: `${service} token (empty removes it)`,
          prompt: "Stored in VS Code secret storage. Use a read-only token.",
          password: true,
          ignoreFocusOut: true
        });
        if (token === undefined) return;
        if (token) await this.context.secrets.store(`devtool.token.${service}`, token.trim());
        else await this.context.secrets.delete(`devtool.token.${service}`);
        if (service !== "github")
          await vscode.commands.executeCommand("workbench.action.openSettings", `devtool.${service}`);
      })
    ];
  }
}
