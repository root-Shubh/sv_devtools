import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { IndexedFile } from "../index/indexer";
import { buildMapHtml, toMapFiles } from "../index/mapHtml";

let panel: vscode.WebviewPanel | undefined;

export function openCodeMap(index: () => Promise<IndexedFile[]>): void {
  if (panel) return panel.reveal();
  let files: IndexedFile[] = [];
  panel = vscode.window.createWebviewPanel("devtool.codeMap", "Code Map", vscode.ViewColumn.Active, {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: []
  });
  const webview = panel.webview;
  panel.onDidDispose(() => (panel = undefined));
  webview.onDidReceiveMessage(async (m: { type: string; index?: number; line?: number }) => {
    if (m.type === "ready") {
      files = await index();
      await webview.postMessage({ type: "index", files: toMapFiles(files) });
    } else if (m.type === "open") {
      // Only files that are in the index can be opened.
      const file = files[m.index ?? -1];
      if (!file) return;
      const editor = await vscode.window.showTextDocument(vscode.Uri.file(file.path), { preview: true });
      if (m.line) {
        const at = new vscode.Position(m.line - 1, 0);
        editor.selection = new vscode.Selection(at, at);
        editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenter);
      }
    }
  });
  webview.html = buildMapHtml(randomBytes(16).toString("base64"));
}
