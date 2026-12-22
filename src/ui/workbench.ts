import * as vscode from "vscode";
import { randomBytes } from "crypto";
import { TRANSFORMS } from "../workbench/transforms";
import { runToolbox, Options } from "../workbench/views";
import { ToolState } from "../state/toolState";
import { buildWorkbenchHtml } from "../workbench/html";
import { suggestTools, Suggestion } from "../workbench/detect";
import {
  BUILT_IN_RECIPES,
  Recipe,
  exportRecipe,
  parseRecipeJson,
  runRecipe,
  validateRecipe
} from "../workbench/recipes";
import { resetTheme, tryTheme } from "./themeTry";

export interface OpenOptions {
  input?: string;
  extra?: string;
  recipe?: Recipe;
}

// The Toolbox: one panel with a tool list, a command bar and a purpose-built view for each kind of result. Only one panel is open at a time.
// Transforms run in the extension (pure code), and the webview only handles the interface.

let panel: vscode.WebviewPanel | undefined;
let target: vscode.TextEditor | undefined; // editor that Replace writes to
let state: ToolState | undefined;
let memento: vscode.Memento | undefined;
let pendingClip: { text: string; top: Suggestion } | undefined; // set only when the opt-in clipboard setting is on
let lastHintKey = "";

function postState(): void {
  if (!panel || !state) return;
  void panel.webview.postMessage({
    type: "state",
    favorites: state.getToolboxFavorites(),
    recent: state.getToolboxRecent()
  });
}

function recipeLists(): { saved: Recipe[]; builtIn: Recipe[] } {
  return { saved: state?.getRecipes() ?? [], builtIn: [...BUILT_IN_RECIPES] };
}

function postRecipes(select?: string): void {
  if (panel) void panel.webview.postMessage({ type: "recipes", recipes: recipeLists(), select });
}

function say(message: string, error = false): void {
  if (panel) void panel.webview.postMessage({ type: "status", message, error });
}

// Opt-in: the clipboard is read only when the user turned on devtool.magic.watchClipboard.
async function offerClipboard(): Promise<void> {
  if (!panel || !vscode.workspace.getConfiguration("devtool.magic").get<boolean>("watchClipboard", false)) return;
  const text = await vscode.env.clipboard.readText();
  if (!text || text.length > 2_000_000) return;
  const key = `${text.length}:${text.slice(0, 200)}`;
  if (key === lastHintKey) return;
  lastHintKey = key;
  const top = suggestTools(text)[0];
  if (!top || top.confidence < 0.8) {
    pendingClip = undefined;
    return;
  }
  pendingClip = { text, top };
  void panel?.webview.postMessage({ type: "clipboardHint", reason: top.reason, label: top.label });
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
  data?: string;
  ext?: string;
  options?: Options;
  steps?: unknown;
  name?: string;
  from?: string;
  to?: string;
  seq?: number;
  target?: string;
  mode?: string;
}): Promise<void> {
  if (!panel) return;
  switch (msg.type) {
    case "themeTry":
    case "themeReset": {
      if (!memento) return;
      const done =
        msg.type === "themeTry" ? await tryTheme(memento, msg.input ?? "", msg.mode ?? "") : await resetTheme(memento);
      say(done.message, done.error);
      return;
    }
    case "transform": {
      const result = runToolbox(msg.id ?? "", msg.input ?? "", msg.extra ?? "", msg.options ?? {});
      void panel.webview.postMessage({ type: "result", result });
      return;
    }
    case "detect": {
      const candidates = suggestTools(msg.text ?? "");
      void panel.webview.postMessage({ type: "detected", seq: msg.seq, target: msg.target, candidates });
      return;
    }
    case "recipeRun": {
      const checked = validateRecipe({ name: "run", steps: msg.steps });
      if (!checked.ok) {
        // An empty recipe is a normal starting point, not an error.
        void panel.webview.postMessage({
          type: "recipeResult",
          run: { ok: true, steps: [], output: msg.input ?? "", totalMs: 0 }
        });
        return;
      }
      void panel.webview.postMessage({ type: "recipeResult", run: runRecipe(checked.recipe, msg.input ?? "") });
      return;
    }
    case "recipeSave": {
      const r = state
        ? await state.saveRecipe({ name: msg.name, steps: msg.steps })
        : { ok: false as const, message: "Not ready." };
      if (r.ok) {
        postRecipes((msg.name ?? "").trim());
        say(`Saved recipe "${(msg.name ?? "").trim()}".`);
      } else say(r.message, true);
      return;
    }
    case "recipeRename": {
      const r = state
        ? await state.renameRecipe(msg.from ?? "", msg.to ?? "")
        : { ok: false as const, message: "Not ready." };
      if (r.ok) {
        postRecipes((msg.to ?? "").trim());
        say("Recipe renamed.");
      } else say(r.message, true);
      return;
    }
    case "recipeDelete": {
      if (state && msg.name) await state.deleteRecipe(msg.name);
      postRecipes();
      say("Recipe deleted.");
      return;
    }
    case "recipeExport": {
      const checked = validateRecipe({ name: msg.name, steps: msg.steps });
      if (!checked.ok) {
        say(checked.message, true);
        return;
      }
      await vscode.env.clipboard.writeText(exportRecipe(checked.recipe));
      say("Recipe copied to the clipboard as JSON.");
      return;
    }
    case "recipeImport": {
      const checked = parseRecipeJson(msg.text ?? "");
      if (!checked.ok) {
        say(checked.message, true);
        return;
      }
      void panel.webview.postMessage({ type: "recipeImported", recipe: checked.recipe });
      say(`Imported "${checked.recipe.name}". Save it to keep it.`);
      return;
    }
    case "useClipboard": {
      const clip = pendingClip;
      pendingClip = undefined;
      if (clip) {
        void panel.webview.postMessage({
          type: "init",
          tool: clip.top.toolId,
          input: clip.top.input ?? clip.text,
          extra: clip.top.extra ?? ""
        });
      }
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
    case "saveFile": {
      const ext = /^[a-z0-9]{1,5}$/.test(msg.ext ?? "") ? (msg.ext as string) : "bin";
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
      const uri = await vscode.window.showSaveDialog({
        defaultUri: folder && vscode.Uri.joinPath(folder, `decoded.${ext}`),
        filters: { [ext.toUpperCase()]: [ext], "All files": ["*"] }
      });
      if (!uri) return;
      await vscode.workspace.fs.writeFile(uri, Buffer.from(msg.data ?? "", "base64"));
      void panel.webview.postMessage({ type: "status", message: "File saved." });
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

export function openWorkbench(context: vscode.ExtensionContext, tool?: string, opts: OpenOptions = {}): void {
  state = new ToolState(context.globalState);
  memento = context.globalState;
  const active = vscode.window.activeTextEditor;
  target = active;
  const seed = opts.input ?? selectedText(active);

  if (panel) {
    panel.reveal(vscode.ViewColumn.Beside, true);
    void panel.webview.postMessage({
      type: "init",
      input: seed === "" && opts.input === undefined ? undefined : seed,
      extra: opts.extra,
      tool,
      recipe: opts.recipe
    });
    void offerClipboard();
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
    initialTool: opts.recipe ? "recipe" : tool,
    initialInput: seed,
    initialExtra: opts.extra,
    initialRecipe: opts.recipe,
    recipes: recipeLists(),
    favorites: state.getToolboxFavorites(),
    recent: state.getToolboxRecent()
  });
  panel.webview.onDidReceiveMessage((msg) => void onMessage(msg), undefined, context.subscriptions);
  panel.onDidChangeViewState((e) => {
    if (e.webviewPanel.active) void offerClipboard();
  });
  void offerClipboard();
  panel.onDidDispose(
    () => {
      pendingClip = undefined;
      lastHintKey = "";
      panel = undefined;
      target = undefined;
      state = undefined;
    },
    undefined,
    context.subscriptions
  );
}
