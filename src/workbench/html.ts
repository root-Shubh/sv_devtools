// HTML for the Toolbox webview. Pure string building, so it can be tested without VS Code.
// Colours come from VS Code theme variables (see styles.ts), so the panel follows dark, light and high-contrast themes.

import { buildClientScript, jsonForScript } from "./client";
import { TOOLBOX_CSS } from "./styles";
import { LAB_CSS } from "../lab/styles";
import { PICKER_HTML } from "../lab/pickerHtml";
import { CRON_HTML } from "./cronBuilder";
import { describeTools, ToolMeta } from "./registry";
import type { Recipe } from "./recipes";

export { jsonForScript };

export interface WorkbenchOptions {
  nonce: string;
  cspSource: string;
  transforms: { id: string; label: string; group: string; hint?: string; extra?: string; generator?: boolean }[];
  initialTool?: string;
  initialInput: string;
  favorites?: string[];
  recent?: string[];
  recipes?: { saved: Recipe[]; builtIn: readonly Recipe[] };
  initialRecipe?: Recipe;
  initialExtra?: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function buildWorkbenchHtml(o: WorkbenchOptions): string {
  // Join the caller's tool list with the view registry, so each tool carries its result kind and options.
  const described = new Map(describeTools().map((t) => [t.id, t]));
  const meta: ToolMeta[] = o.transforms.map((t) => {
    const d = described.get(t.id);
    return { ...t, result: d?.result ?? "text", options: d?.options };
  });
  const groups = [...new Set(meta.map((t) => t.group))];
  const options = groups
    .map((g) => {
      const items = meta
        .filter((t) => t.group === g)
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.label)}</option>`)
        .join("");
      return `<optgroup label="${escapeHtml(g)}">${items}</optgroup>`;
    })
    .join("");

  const script = buildClientScript({
    meta,
    initialTool: o.initialTool ?? "json-format",
    initialInput: o.initialInput,
    favorites: o.favorites ?? [],
    recent: o.recent ?? [],
    recipes: { saved: o.recipes?.saved ?? [], builtIn: [...(o.recipes?.builtIn ?? [])] },
    initialRecipe: o.initialRecipe,
    initialExtra: o.initialExtra
  });

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${o.cspSource} 'nonce-${o.nonce}'; script-src 'nonce-${o.nonce}';">
<title>Dev Tool Toolbox</title>
<style nonce="${o.nonce}">${TOOLBOX_CSS}${LAB_CSS}</style>
</head>
<body>
<div class="app">
  <nav class="rail" aria-label="Tools">
    <div class="brand"><span class="dot" aria-hidden="true"></span>Toolbox</div>
    <button id="finder" class="finder" type="button" aria-haspopup="dialog">
      <svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM11 11l3.5 3.5"/></svg>
      <span class="label">Find a tool</span><kbd>Ctrl K</kbd>
    </button>
    <div id="groups" class="groups"></div>
  </nav>
  <div class="col">
    <header class="top">
      <div class="titles">
        <h1 id="title">Toolbox</h1>
        <div id="sub" class="sub"></div>
      </div>
      <select id="picker" class="picker" aria-label="Tool">${options}</select>
      <button id="fav" class="btn icon" type="button" aria-pressed="false" aria-label="Favourite this tool" title="Favourite this tool">
        <svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.5 4.2 13.6l.7-4.3-3.1-3 4.3-.6z"/></svg>
      </button>
      <button id="again" class="btn" type="button" hidden>Run again</button>
      <button id="swap" class="btn" type="button" title="Move the result into the input">Use result as input</button>
      <button id="clear" class="btn" type="button">Clear</button>
    </header>
    <div id="options" class="options"></div>
    <div id="hint" class="hint" role="status" hidden></div>
    <div id="work" class="work">
      <section class="pane" id="in-pane" aria-labelledby="in-title">
        <div class="pane-head"><span id="in-title">Input</span><span class="tools num" id="in-count">0 chars</span></div>
        <textarea id="input" spellcheck="false" aria-labelledby="in-title"></textarea>
      </section>
      <section class="pane" id="extra-pane" aria-labelledby="extra-title" hidden>
        <div class="pane-head"><span id="extra-title"></span></div>
        <textarea id="extra" spellcheck="false" aria-labelledby="extra-title"></textarea>
      </section>
      ${PICKER_HTML}
      ${CRON_HTML}
      <section class="pane result-pane" aria-labelledby="out-title">
        <div class="pane-head">
          <span id="out-title">Result</span>
          <span class="tools"><span id="out-tools" class="tools"></span><span class="num" id="out-count"></span>
            <button id="copy" class="btn primary" type="button">Copy</button>
            <button id="replace" class="btn" type="button" title="Replace the selection in the editor you opened the Toolbox from">Replace</button>
          </span>
        </div>
        <div id="result" class="result" aria-live="polite" tabindex="0"></div>
      </section>
    </div>
    <footer class="foot" role="status">
      <span id="msg" class="msg"></span>
      <span id="stats" class="stat"></span>
    </footer>
  </div>
</div>
<div id="scrim" class="scrim" hidden>
  <div class="bar" role="dialog" aria-modal="true" aria-label="Find a tool">
    <input id="bar-input" type="text" role="combobox" aria-expanded="true" aria-controls="bar-list" aria-autocomplete="list"
      placeholder="Search tools, or paste anything to detect it" autocomplete="off" spellcheck="false">
    <ul id="bar-list" role="listbox" aria-label="Tools"></ul>
    <div class="keys"><span><kbd>Up</kbd> <kbd>Down</kbd> move</span><span><kbd>Enter</kbd> open</span><span><kbd>Ctrl Enter</kbd> favourite</span><span>Paste text to detect it</span><span><kbd>Esc</kbd> close</span></div>
  </div>
</div>
<script nonce="${o.nonce}">
${script}
</script>
</body>
</html>`;
}
