// Thin, lazy entry for Dev Flow. Only `vscode` is imported statically; the controller loads on first use.
import * as vscode from "vscode";

export function registerFlow(context: vscode.ExtensionContext): void {
  const controller = () => import("./controller");
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider("devtool.flow", {
      resolveWebviewView: async (view) => (await controller()).attachView(context, view)
    })
  );
  for (const name of ["open", "newTicketBranch", "commit", "openPr", "scanStaged", "scanTree"]) {
    context.subscriptions.push(
      vscode.commands.registerCommand(`devtool.flow.${name}`, async () => (await controller()).run(context, name))
    );
  }
  // The status bar is off until the user enables it; only then is the controller loaded at startup.
  if (vscode.workspace.getConfiguration("devtool").get("flow.statusBar"))
    void controller().then((c) => c.syncStatusBar(context));
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration("devtool.flow.statusBar") &&
        vscode.workspace.getConfiguration("devtool").get("flow.statusBar")
      )
        void controller().then((c) => c.syncStatusBar(context));
    })
  );
}
