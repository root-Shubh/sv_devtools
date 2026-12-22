// The Claude folder page: skills, agents, commands and settings of the project and the user. File work is in
// ../claude; this file is the panel, the confirmations and the trash.
import * as vscode from "vscode";
import * as os from "node:os";
import { randomBytes } from "node:crypto";
import { expandPath } from "../ai/locate";
import { redact } from "../ai/redact";
import * as store from "../claude/store";
import { buildClaudeManagerHtml } from "./claudeManagerHtml";

interface Message {
  type: string;
  id?: string;
  scope?: store.Scope;
  kind?: store.Kind;
  name?: string;
  description?: string;
  text?: string;
  version?: string;
}

// The same folders the chat agents use: CLAUDE_CONFIG_DIR may come from devtool.ai.env.
function folders(): store.Folders {
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  const extra = vscode.workspace.getConfiguration("devtool").get<Record<string, string>>("ai.env", {});
  const env = { ...process.env, ...extra };
  if (env.CLAUDE_CONFIG_DIR) {
    env.CLAUDE_CONFIG_DIR = expandPath(env.CLAUDE_CONFIG_DIR, { env: process.env, home: os.homedir() }, workspace);
  }
  return store.claudeFolders(os.homedir(), env, workspace);
}

const openFile = async (file: string) => {
  await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
};

const confirm = async (question: string, yes: string, detail?: string) =>
  (await vscode.window.showWarningMessage(question, { modal: true, detail }, yes)) === yes;

let panel: vscode.WebviewPanel | undefined;

export function openClaudeManager(context: vscode.ExtensionContext): void {
  if (panel) {
    panel.reveal();
    return;
  }
  const page = vscode.window.createWebviewPanel("devtool.claudePage", "Claude Folder", vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [],
    retainContextWhenHidden: true
  });
  panel = page;
  page.iconPath = vscode.Uri.joinPath(context.extensionUri, "media", "icon.svg");

  // Only what was listed can be acted on: the page sends an id, never a path.
  let items: store.Item[] = [];
  const post = async () => {
    const f = folders();
    items = store.scanItems(f);
    await page.webview.postMessage({
      type: "state",
      data: {
        project: !!store.scopeDir(f, "project"),
        items: items.map(({ path: _path, file: _file, ...rest }) => ({
          ...rest,
          description: redact(rest.description)
        })),
        settings: store.scanSettings(f)
      }
    });
  };

  const handle = async (msg: Message): Promise<void> => {
    const f = folders();
    const id = msg.id ?? "";
    const item = items.find((i) => i.id === id);
    const settings = item ? undefined : store.scanSettings(f).find((s) => s.id === id);
    const label = item ? `the ${item.kind.slice(0, -1)} "${item.name}" (${item.scope})` : settings?.label;
    if (msg.type === "create" && msg.scope && msg.kind) {
      const file = store.createItem(f, msg.scope, msg.kind, msg.name ?? "", msg.description ?? "");
      await page.webview.postMessage({ type: "done", message: "Created. New Claude sessions will pick it up." });
      await post();
      return openFile(file);
    }
    if (msg.type === "createSettings") {
      const file = store.createSettings(f, id);
      await post();
      return openFile(file);
    }
    if (msg.type === "open") {
      if (item) {
        // A link that leads out of the folder is listed but not opened.
        store.deletePath(f, item);
        return openFile(item.file);
      }
      if (!settings?.exists) return;
      // The same link check as for items; Claude Code's own file is only ever opened.
      if (!settings.readOnly) store.deleteSettingsPath(f, id);
      return openFile(settings.path);
    }
    if (msg.type === "edit" && (item || settings)) {
      const text = item ? store.readItem(f, item) : store.readSettings(f, id);
      return void (await page.webview.postMessage({
        type: "content",
        id,
        title: label,
        text,
        version: store.versionOf(text)
      }));
    }
    if (msg.type === "save" && (item || settings)) {
      if (!(await confirm(`Save the changes to ${label}?`, "Save"))) return;
      if (item) store.saveItem(f, item, msg.text ?? "", msg.version ?? "");
      else store.saveSettings(f, id, msg.text ?? "", msg.version ?? "");
      await page.webview.postMessage({ type: "done", message: "Saved." });
    } else if (msg.type === "toggle" && item) {
      const verb = item.enabled ? "Disable" : "Enable";
      const detail = item.enabled
        ? "It moves to the .claude/disabled folder, where Claude Code does not look. Enable moves it back."
        : "It moves back where Claude Code finds it.";
      if (!(await confirm(`${verb} ${label}?`, verb, detail))) return;
      store.setEnabled(f, item, !item.enabled);
    } else if (msg.type === "delete" && (item || settings?.exists)) {
      const target = item ? store.deletePath(f, item) : store.deleteSettingsPath(f, id);
      if (!(await confirm(`Delete ${label}?`, "Delete", `${target}\nIt is moved to the trash.`))) return;
      await vscode.workspace.fs.delete(vscode.Uri.file(target), { recursive: true, useTrash: true });
    } else if (msg.type !== "ready" && msg.type !== "refresh") {
      return;
    }
    await post();
  };

  const run = (msg: Message) =>
    handle(msg).catch(async (e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      await page.webview.postMessage({ type: "error", message });
      void vscode.window.showErrorMessage(`Dev Tool: ${message}`);
    });

  const listeners = [
    page.webview.onDidReceiveMessage((msg: Message) => void run(msg)),
    // Files edited in the editor are checked again as soon as they are saved.
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (/[\\/]\.claude([\\/.]|$)|\.mcp\.json$|\.md$|settings(\.local)?\.json$/.test(doc.uri.fsPath)) {
        void run({ type: "refresh" });
      }
    }),
    page.onDidChangeViewState(() => {
      if (page.visible) void run({ type: "refresh" });
    })
  ];
  page.onDidDispose(() => {
    listeners.forEach((l) => l.dispose());
    panel = undefined;
  });
  page.webview.html = buildClaudeManagerHtml(randomBytes(16).toString("hex"));
}
