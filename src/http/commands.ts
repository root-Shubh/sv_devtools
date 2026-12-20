import * as vscode from "vscode";
import { parseCurl } from "./curl";
import { openApiClient, previewForConfirm } from "./panel";
import { blockToSpec, findBlockAtLine, parseRequestFile } from "./requestFile";
import { emptyRequest } from "./types";

// Command handlers for the API Client. Loaded lazily from extension.ts.

export async function newRequest(context: vscode.ExtensionContext): Promise<void> {
  await openApiClient(context, { request: emptyRequest() });
}

export async function importCurl(context: vscode.ExtensionContext): Promise<void> {
  const text = await vscode.env.clipboard.readText();
  const { request, warnings } = parseCurl(text);
  if (!request.url) {
    void vscode.window.showWarningMessage(
      "The clipboard does not hold a cURL command. Copy one (for example from browser DevTools) and try again."
    );
    return;
  }
  await openApiClient(context, {
    request,
    message: warnings.length
      ? `Imported with notes: ${warnings.slice(0, 3).join("; ")}`
      : "Imported from cURL. Review it, then press Send."
  });
}

// Sends the request at the cursor in a .http / .rest file. The user asked for it by running the command or
// pressing the CodeLens. When the request uses variables, the resolved address is confirmed first.
export async function sendFromFile(context: vscode.ExtensionContext, line?: number): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage("Open a .http or .rest file first.");
    return;
  }
  const parsed = parseRequestFile(editor.document.getText());
  const block = findBlockAtLine(parsed.blocks, line ?? editor.selection.active.line);
  if (!block) {
    void vscode.window.showWarningMessage("No request found. Write a line such as: GET https://example.com/items");
    return;
  }
  const request = blockToSpec(block);
  if (request.body.kind === "file" && !/^[a-z]:|^[/\\]/i.test(request.body.path)) {
    const folder = vscode.Uri.joinPath(editor.document.uri, "..").fsPath;
    request.body = { kind: "file", path: vscode.Uri.joinPath(vscode.Uri.file(folder), request.body.path).fsPath };
  }
  const check = await previewForConfirm(request, parsed.variables);
  if ("error" in check) {
    void vscode.window.showErrorMessage(`Not sent: ${check.error}`);
    return;
  }
  if (check.usesVariables) {
    const pick = await vscode.window.showInformationMessage(
      `Send ${request.method} ${check.url}?`,
      { modal: true, detail: "Secret values are hidden in this address." },
      "Send"
    );
    if (pick !== "Send") return;
  }
  await openApiClient(context, { request, fileVars: parsed.variables, send: true });
}

export class RequestCodeLens implements vscode.CodeLensProvider {
  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    const { blocks } = parseRequestFile(doc.getText());
    return blocks.map(
      (b) =>
        new vscode.CodeLens(new vscode.Range(b.requestLine, 0, b.requestLine, 0), {
          title: "Send Request",
          command: "devtool.http.send",
          arguments: [b.requestLine]
        })
    );
  }
}

export const tool = {
  async run(): Promise<void> {
    await vscode.commands.executeCommand("devtool.http.new");
  }
};
