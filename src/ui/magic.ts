import * as vscode from "vscode";
import { ToolState } from "../state/toolState";
import { suggestTools, MAX_DETECT_CHARS } from "../workbench/detect";
import { BUILT_IN_RECIPES, Recipe, runRecipe } from "../workbench/recipes";

// Commands for the Magic features. The clipboard is read only here, when the user runs a command.

export async function magicClipboard(context: vscode.ExtensionContext): Promise<void> {
  const text = await vscode.env.clipboard.readText();
  if (!text.trim()) {
    void vscode.window.showInformationMessage("Dev Tool: the clipboard is empty.");
    return;
  }
  if (text.length > MAX_DETECT_CHARS) {
    void vscode.window.showWarningMessage(
      "Dev Tool: the clipboard text is too large to detect (over 2 million characters)."
    );
    return;
  }
  const best = suggestTools(text)[0];
  const open = (await import("./workbench")).openWorkbench;
  if (!best) {
    void vscode.window.showInformationMessage("Dev Tool: nothing recognised, so the text is open in Magic decode.");
    open(context, "magic", { input: text, extra: "" });
    return;
  }
  open(context, best.toolId, { input: best.input ?? text, extra: best.extra ?? "" });
}

interface RecipeItem extends vscode.QuickPickItem {
  recipe: Recipe;
}

export async function runRecipeCommand(context: vscode.ExtensionContext): Promise<void> {
  const state = new ToolState(context.globalState);
  const items: RecipeItem[] = [
    ...state
      .getRecipes()
      .map((recipe) => ({ recipe, label: recipe.name, description: "saved", detail: chain(recipe) })),
    ...BUILT_IN_RECIPES.map((recipe) => ({
      recipe,
      label: recipe.name,
      description: "built in",
      detail: chain(recipe)
    }))
  ];
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: "Run a recipe on the selection, or on the clipboard when nothing is selected"
  });
  if (!picked) return;

  const editor = vscode.window.activeTextEditor;
  const hasSelection = !!editor && !editor.selection.isEmpty;
  const input =
    hasSelection && editor ? editor.document.getText(editor.selection) : await vscode.env.clipboard.readText();
  if (!input) {
    void vscode.window.showInformationMessage("Dev Tool: select some text or copy some first.");
    return;
  }
  const run = runRecipe(picked.recipe, input);
  if (!run.ok) {
    const failed = run.steps[run.failedAt ?? 0];
    const choice = await vscode.window.showErrorMessage(
      `Recipe "${picked.recipe.name}" stopped at step ${(run.failedAt ?? 0) + 1} (${failed.label}): ${run.message ?? "failed"}`,
      "Open in Toolbox"
    );
    if (choice) (await import("./workbench")).openWorkbench(context, "recipe", { input, recipe: picked.recipe });
    return;
  }

  const openDoc = "Open in new document";
  const replace = "Replace selection";
  const copy = "Copy result";
  const actions = hasSelection ? [openDoc, replace, copy] : [openDoc, copy];
  const action = await vscode.window.showQuickPick(actions, {
    placeHolder: `${picked.recipe.name}: ${run.output.length} characters in ${run.totalMs} ms`
  });
  if (action === openDoc) {
    let language = "plaintext";
    try {
      JSON.parse(run.output);
      language = "json";
    } catch {
      // Not JSON, so it stays plain text.
    }
    const doc = await vscode.workspace.openTextDocument({ content: run.output, language });
    await vscode.window.showTextDocument(doc, { preview: true, viewColumn: vscode.ViewColumn.Beside });
  } else if (action === replace && editor) {
    const sure = await vscode.window.showWarningMessage(
      `Replace the selected text with the result of "${picked.recipe.name}"? You can undo this with Ctrl+Z.`,
      { modal: true },
      "Replace"
    );
    if (sure === "Replace") await editor.edit((b) => b.replace(editor.selection, run.output));
  } else if (action === copy) {
    await vscode.env.clipboard.writeText(run.output);
  }
}

function chain(recipe: Recipe): string {
  return recipe.steps.map((s) => s.id).join(" > ");
}
