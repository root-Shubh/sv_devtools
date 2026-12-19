import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { TRANSFORMS } from "../workbench/transforms";
import { runToolbox, Options } from "../workbench/views";
import { ToolState } from "../state/toolState";
import { buildWorkbenchHtml } from "../workbench/html";

// The Toolbox: one panel with a tool list, a command bar and a purpose-built view for each kind of result. Only one panel is open at a time.
// Transforms run in the extension (pure code), and the webview only handles the interface.

let panel: vscode.WebviewPanel | undefined;
let target: vscode.TextEditor | undefined; // editor that Replace writes to
let state: ToolState | undefined;

function postState(): void {
  if (!panel || !state) return;
  void panel.webview.postMessage({
    type: "state",
    favorites: state.getToolboxFavorites(),
    recent: state.getToolboxRecent()
  });
}

function selectedText(editor: vscode.TextEditor | undefined): string {
  return editor && !editor.selection.isEmpty ? editor.document.getText(editor.selection) : "";
}

function nonce(): string {
  return randomBytes(16).toString("base64");
}

async function onMessage(msg: {
  type: string;
  id?: string;
  input?: string;
  extra?: string;
  text?: string;
  options?: Options;
}): Promise<void> {
  if (!panel) return;
  switch (msg.type) {
    case "transform": {
      const result = runToolbox(msg.id ?? "", msg.input ?? "", msg.extra ?? "", msg.options ?? {});
      void panel.webview.postMessage({ type: "result", result });
      return;
    }
    case "toggleFavorite": {
      if (msg.id && state) await state.toggleToolboxFavorite(msg.id);
      postState();
      return;
    }
    case "used": {
      if (msg.id && state) await state.markToolboxUsed(msg.id);
      postState();
      return;
    }
    case "copy": {
      await vscode.env.clipboard.writeText(msg.text ?? "");
      void panel.webview.postMessage({ type: "status", message: "Copied to clipboard." });
      return;
    }
    case "replace": {
      const editor = target && vscode.window.visibleTextEditors.includes(target) ? target : undefined;
      if (!editor || editor.selection.isEmpty) {
        void panel.webview.postMessage({
          type: "status",
          message: "Select text in an editor first, then open the Workbench from that editor to replace it.",
          error: true
        });
        return;
      }
      const ok = await editor.edit((b) => b.replace(editor.selection, msg.text ?? ""));
      void panel.webview.postMessage({
        type: "status",
        message: ok ? "Selection replaced." : "The editor did not accept the change.",
        error: !ok
      });
      return;
    }
  }
}

export function openWorkbench(context: vscode.ExtensionContext, tool?: string, input?: string): void {
  state = new ToolState(context.globalState);
  const active = vscode.window.activeTextEditor;
  target = active;
  const seed = input ?? selectedText(active);

  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside, true);
    void panel.webview.postMessage({ type: "init", input: seed, tool });
    return;
  }

  panel = vscode.window.createWebviewPanel("devtool.workbench", "Dev Tool Toolbox", vscode.ViewColumn.Beside, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: []
  });
  const n = nonce();
  panel.webview.html = buildWorkbenchHtml({
    nonce: n,
    cspSource: panel.webview.cspSource,
    transforms: TRANSFORMS.map(({ id, label, group, hint, extra, generator }) => ({
      id,
      label,
      group,
      hint,
      extra,
      generator
    })),
    initialTool: tool,
    initialInput: seed,
    favorites: state.getToolboxFavorites(),
    recent: state.getToolboxRecent()
  });
  panel.webview.onDidReceiveMessage((msg) => void onMessage(msg), undefined, context.subscriptions);
  panel.onDidDispose(
    () => {
      panel = undefined;
      target = undefined;
      state = undefined;
    },
    undefined,
    context.subscriptions
  );
}
