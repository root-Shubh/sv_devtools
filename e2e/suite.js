// Runs inside VS Code: activation, command registration, an editor transform and the panels.
const assert = require("assert");
const vscode = require("vscode");

function within(ms, label, work) {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} did not finish in ${ms} ms`)), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

exports.run = async () => {
  const extension = vscode.extensions.getExtension("svroot.sv-devtools");
  assert.ok(extension, "extension not found");
  await within(30000, "activation", extension.activate());

  const registered = new Set(await vscode.commands.getCommands(true));
  const missing = extension.packageJSON.contributes.commands.filter((c) => !registered.has(c.command));
  assert.deepStrictEqual(
    missing.map((c) => c.command),
    [],
    "contributed commands without a handler"
  );

  const source = await vscode.workspace.openTextDocument({ content: "hello" });
  const editor = await vscode.window.showTextDocument(source);
  editor.selection = new vscode.Selection(0, 0, 0, 5);
  // The command stays pending while its "Replace source" notification is open, so wait for the output instead.
  vscode.commands.executeCommand("devtool.ctx.base64Encode").then(undefined, (e) => console.error(e));
  const produced = () => vscode.workspace.textDocuments.some((d) => d.getText() === "aGVsbG8=");
  for (let i = 0; i < 150 && !produced(); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(produced(), "Base64 output was not produced");

  for (const command of [
    "devtool.showTools",
    "devtool.openWorkbench",
    "devtool.flow.open",
    "devtool.http.new",
    "devtool.codeMap"
  ]) {
    await within(30000, command, vscode.commands.executeCommand(command));
    console.log(`ok ${command}`);
  }
  // Every command, as the palette would run it: with no arguments. One that waits on a dialog stays pending,
  // which is fine; one that rejects is broken.
  // Hidden from the palette means it only runs from a tree item or a right-click, which pass it a target.
  const hidden = new Set(
    (extension.packageJSON.contributes.menus.commandPalette ?? [])
      .filter((m) => m.when === "false")
      .map((m) => m.command)
  );
  const broken = [];
  for (const { command } of extension.packageJSON.contributes.commands) {
    if (command === "devtool.reloadWindow" || hidden.has(command)) continue; // reloading would end the test run
    await vscode.window.showTextDocument(source);
    editor.selection = new vscode.Selection(0, 0, 0, 5);
    await Promise.race([
      vscode.commands.executeCommand(command).then(undefined, (e) => broken.push(`${command}: ${e.message}`)),
      new Promise((r) => setTimeout(r, 700))
    ]);
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
  }
  assert.deepStrictEqual(broken, [], "commands that failed");
  console.log(`ok all commands`);
  console.log("e2e passed");
};
