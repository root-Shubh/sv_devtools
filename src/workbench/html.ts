// HTML for the Workbench webview. Pure string building, so it can be tested without VS Code.
// Colours come from VS Code theme variables only, so the panel follows dark, light and high-contrast themes.

export interface WorkbenchOptions {
  nonce: string;
  cspSource: string;
  transforms: { id: string; label: string; group: string; hint?: string; extra?: string; generator?: boolean }[];
  initialTool?: string;
  initialInput: string;
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Safe to embed in a <script> block: stops "</script>" and HTML characters from ending the block.
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

export function buildWorkbenchHtml(o: WorkbenchOptions): string {
  const groups = [...new Set(o.transforms.map((t) => t.group))];
  const options = groups
    .map((g) => {
      const items = o.transforms
        .filter((t) => t.group === g)
        .map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.label)}</option>`)
        .join("");
      return `<optgroup label="${escapeHtml(g)}">${items}</optgroup>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${o.cspSource} 'nonce-${o.nonce}'; script-src 'nonce-${o.nonce}';">
<title>Dev Tool Workbench</title>
<style nonce="${o.nonce}">
  :root { color-scheme: light dark; --line: var(--vscode-widget-border, var(--vscode-input-border, transparent)); }
  * { box-sizing: border-box; }
  body {
    margin: 0; height: 100vh; display: flex; overflow: hidden;
    font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
    color: var(--vscode-foreground); background: var(--vscode-editor-background);
  }
  nav { width: 230px; flex: none; display: flex; flex-direction: column; border-right: 1px solid var(--line);
    background: var(--vscode-sideBar-background); }
  nav input { margin: 12px; padding: 6px 10px; }
  #rail { overflow: auto; padding: 0 8px 12px; }
  #rail h2 { margin: 12px 8px 4px; font-size: 0.75em; letter-spacing: 0.08em; text-transform: uppercase;
    color: var(--vscode-descriptionForeground); }
  #rail button { display: block; width: 100%; text-align: left; padding: 4px 8px; background: transparent;
    color: var(--vscode-foreground); }
  #rail button:hover { background: var(--vscode-list-hoverBackground); }
  #rail button[aria-current="true"] { background: var(--vscode-list-activeSelectionBackground);
    color: var(--vscode-list-activeSelectionForeground); }
  main { flex: 1; min-width: 0; display: flex; flex-direction: column; padding: 16px 20px; overflow: auto; }
  header { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 12px; }
  h1 { font-size: 1.35em; font-weight: 600; margin: 0 auto 0 0; }
  select, button, textarea, input { font: inherit; border-radius: 6px; }
  input, select { color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--line); }
  select { display: none; padding: 5px 8px; min-width: 180px; }
  button { padding: 6px 14px; cursor: pointer; border: 1px solid transparent;
    color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
  button.secondary:hover { background: var(--vscode-button-secondaryHoverBackground); }
  button:focus-visible, select:focus-visible, textarea:focus-visible, input:focus-visible {
    outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
  #extra-wrap { margin-bottom: 12px; }
  #extra-wrap[hidden], #again[hidden] { display: none; }
  #extra { width: 100%; min-height: 64px; flex: none; }
  /* Compare tools: the two sides next to each other, the result across the bottom. */
  .panes.compare > #extra-wrap { display: flex; flex-direction: column; margin: 0; min-width: 0; min-height: 0; }
  .panes.compare > #extra-wrap > #extra { flex: 1; min-height: 0; }
  .panes.compare > #out-pane { grid-column: 1 / -1; }
  .panes.compare { grid-template-rows: minmax(150px, 1fr) minmax(170px, 1.2fr); }
  .panes { flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; min-height: 280px; }
  .pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .pane-title { display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 0.9em;
    color: var(--vscode-descriptionForeground); }
  textarea, pre {
    flex: 1; margin: 0; padding: 12px; min-height: 0; border-radius: 10px; resize: none; overflow: auto;
    font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size);
    color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--line);
    white-space: pre-wrap; word-break: break-word; }
  pre.output { color: var(--vscode-editor-foreground); }
  .status { min-height: 1.4em; margin-top: 8px; font-size: 0.9em; color: var(--vscode-descriptionForeground); }
  .status.error { color: var(--vscode-errorForeground); }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .hint { color: var(--vscode-descriptionForeground); font-size: 0.85em; }
  @media (max-width: 720px) {
    nav { display: none; }
    select { display: block; }
    .panes { grid-template-columns: 1fr; grid-auto-rows: minmax(180px, 1fr); }
  }
</style>
</head>
<body>
<nav aria-label="Tools">
  <input id="search" type="search" placeholder="Search tools" aria-label="Search tools">
  <div id="rail"></div>
</nav>
<main>
<header>
  <h1 id="title">Toolbox</h1>
  <select id="tool" aria-label="Tool">${options}</select>
  <button id="again" class="secondary" type="button" hidden>Run again</button>
  <button id="swap" class="secondary" type="button" title="Move output into input">Swap</button>
  <button id="clear" class="secondary" type="button">Clear</button>
</header>
<div id="extra-wrap" hidden>
  <div class="pane-title"><span id="extra-title"></span></div>
  <textarea id="extra" spellcheck="false" aria-labelledby="extra-title"></textarea>
</div>
<div class="panes">
  <section class="pane" aria-labelledby="in-title">
    <div class="pane-title"><span id="in-title">Input</span><span class="hint" id="in-count">0 chars</span></div>
    <textarea id="input" spellcheck="false"></textarea>
  </section>
  <section class="pane" id="out-pane" aria-labelledby="out-title">
    <div class="pane-title"><span id="out-title">Output</span><span class="hint" id="out-count"></span></div>
    <pre id="output" class="output" aria-live="polite" tabindex="0"></pre>
  </section>
</div>
<div class="actions">
  <button id="copy" type="button">Copy output</button>
  <button id="replace" class="secondary" type="button">Replace selection in editor</button>
</div>
<div id="status" class="status" role="status"></div>
</main>

<script nonce="${o.nonce}">
(function () {
  var vscode = acquireVsCodeApi();
  var tool = document.getElementById('tool');
  var input = document.getElementById('input');
  var output = document.getElementById('output');
  var status = document.getElementById('status');
  var inCount = document.getElementById('in-count');
  var outCount = document.getElementById('out-count');
  var latest = { ok: true, text: '' };
  var timer = null;
  var meta = ${jsonForScript(o.transforms)};
  var extra = document.getElementById('extra');
  var rail = document.getElementById('rail');
  var search = document.getElementById('search');

  function current() { return meta.filter(function (t) { return t.id === tool.value; })[0]; }

  function drawRail() {
    var q = search.value.trim().toLowerCase();
    var group = '';
    rail.textContent = '';
    var order = ['Format', 'Compare', 'Convert', 'Encode', 'Inspect', 'Generate', 'Text', 'Hash', 'Escape'];
    meta.slice().sort(function (a, b) { return order.indexOf(a.group) - order.indexOf(b.group); }).forEach(function (t) {
      if (q && (t.label + ' ' + t.group).toLowerCase().indexOf(q) < 0) return;
      if (t.group !== group) {
        group = t.group;
        rail.appendChild(document.createElement('h2')).textContent = group;
      }
      var b = rail.appendChild(document.createElement('button'));
      b.type = 'button';
      b.textContent = t.label;
      b.setAttribute('aria-current', String(t.id === tool.value));
      b.addEventListener('click', function () { choose(t.id); });
    });
  }

  function choose(id) {
    tool.value = id;
    var t = current();
    document.getElementById('title').textContent = t.label;
    input.placeholder = t.hint || 'Paste or type here. Output updates as you type.';
    input.setAttribute('aria-label', 'Input');
    document.getElementById('extra-wrap').hidden = !t.extra;
    document.getElementById('extra-title').textContent = t.extra || '';
    document.getElementById('again').hidden = !t.generator;
    var compare = t.group === 'Compare';
    var panes = document.querySelector('.panes');
    var wrap = document.getElementById('extra-wrap');
    panes.classList.toggle('compare', compare);
    if (compare) panes.insertBefore(wrap, document.getElementById('out-pane'));
    else panes.parentNode.insertBefore(wrap, panes);
    document.getElementById('in-title').textContent = compare ? t.hint : 'Input';
    drawRail();
    request();
  }

  function setStatus(message, isError) {
    status.textContent = message || '';
    status.className = 'status' + (isError ? ' error' : '');
  }

  function render(result) {
    latest = result;
    if (result.ok) {
      output.textContent = result.text;
      output.className = 'output';
      outCount.textContent = result.text ? result.text.length + ' chars' : '';
      setStatus('');
    } else {
      output.textContent = '';
      output.className = 'output error';
      outCount.textContent = '';
      setStatus(result.message, true);
    }
  }

  function request() {
    inCount.textContent = input.value.length + ' chars';
    clearTimeout(timer);
    timer = setTimeout(function () {
      vscode.postMessage({ type: 'transform', id: tool.value, input: input.value, extra: current().extra ? extra.value : '' });
    }, 150);
  }

  input.addEventListener('input', request);
  extra.addEventListener('input', request);
  tool.addEventListener('change', function () { choose(tool.value); });
  search.addEventListener('input', drawRail);
  document.getElementById('again').addEventListener('click', request);

  document.getElementById('swap').addEventListener('click', function () {
    if (!latest.ok) { setStatus('Nothing to swap: the output is an error.', true); return; }
    input.value = latest.text;
    request();
  });

  document.getElementById('clear').addEventListener('click', function () {
    input.value = '';
    request();
    input.focus();
  });

  document.getElementById('copy').addEventListener('click', function () {
    if (!latest.ok || !latest.text) { setStatus('Nothing to copy yet.', true); return; }
    vscode.postMessage({ type: 'copy', text: latest.text });
  });

  document.getElementById('replace').addEventListener('click', function () {
    if (!latest.ok) { setStatus('Fix the error before replacing.', true); return; }
    vscode.postMessage({ type: 'replace', text: latest.text });
  });

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (msg.type === 'result') render(msg.result);
    if (msg.type === 'status') setStatus(msg.message, !!msg.error);
    if (msg.type === 'init') {
      if (msg.input) input.value = msg.input;
      if (msg.tool) choose(msg.tool); else request();
    }
  });

  // Initial state from the extension.
  input.value = ${jsonForScript(o.initialInput)};
  choose(${jsonForScript(o.initialTool ?? "json-format")});
  input.focus();
})();
</script>
</body>
</html>`;
}
