// HTML for the chat view. Uses VS Code theme colours, so it follows light, dark and high contrast.
import { MARKDOWN_SCRIPT } from "./markdownClient";

/** The terminal drawing library, when the terminal is shown inside the panel. */
export interface TerminalAssets {
  scripts: string[];
  style: string;
  cspSource: string;
}

export function buildChatHtml(nonce: string, terminal?: TerminalAssets): string {
  // The library styles its own elements as it draws, which a nonce cannot cover. Scripts still need the nonce.
  const styles = terminal ? `${terminal.cspSource} 'unsafe-inline'` : `'nonce-${nonce}'`;
  const links = terminal
    ? `<link rel="stylesheet" href="${terminal.style}">` +
      terminal.scripts.map((src) => `<script nonce="${nonce}" src="${src}"></script>`).join("")
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${styles}; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body { margin:0; padding:0; height:100vh; display:flex; flex-direction:column; font-family:var(--vscode-font-family);
    font-size:var(--vscode-font-size); color:var(--vscode-foreground); }
  header { display:flex; flex-direction:column; gap:4px; padding:6px 8px;
    border-bottom:1px solid var(--vscode-contrastBorder, var(--vscode-widget-border, var(--vscode-panel-border))); }
  .bar { display:flex; align-items:center; gap:4px; min-width:0; }
  h1 { flex:1; min-width:0; margin:0; font-size:1em; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .icon { flex:none; display:inline-flex; align-items:center; justify-content:center; width:26px; height:26px; padding:0;
    background:transparent; color:var(--vscode-icon-foreground, var(--vscode-foreground)); }
  .icon:hover { background:var(--vscode-toolbar-hoverBackground); }
  .icon svg { width:16px; height:16px; fill:none; stroke:currentColor; stroke-width:1.4; stroke-linecap:round; stroke-linejoin:round; }
  #more svg { stroke-width:2.4; }
  .icon[aria-pressed="true"], .icon[aria-expanded="true"] { background:var(--vscode-toolbar-activeBackground, var(--vscode-toolbar-hoverBackground));
    outline:1px solid var(--vscode-contrastActiveBorder, transparent); }
  .menuwrap { position:relative; flex:none; }
  #menu { position:absolute; z-index:5; right:0; top:100%; margin-top:2px; min-width:180px; padding:4px; display:flex; flex-direction:column;
    border-radius:6px; background:var(--vscode-menu-background, var(--vscode-dropdown-background));
    color:var(--vscode-menu-foreground, var(--vscode-dropdown-foreground));
    border:1px solid var(--vscode-contrastBorder, var(--vscode-menu-border, var(--vscode-widget-border, var(--vscode-panel-border))));
    box-shadow:0 2px 8px var(--vscode-widget-shadow, transparent); }
  #menu button { display:flex; justify-content:space-between; gap:12px; text-align:left; white-space:nowrap; background:transparent;
    color:inherit; padding:4px 8px; border-radius:4px; }
  #menu button:hover, #menu button:focus { background:var(--vscode-menu-selectionBackground, var(--vscode-list-hoverBackground));
    color:var(--vscode-menu-selectionForeground, inherit); outline:1px solid var(--vscode-contrastActiveBorder, transparent); outline-offset:-1px; }
  #verbose .check { visibility:hidden; }
  #verbose[aria-checked="true"] .check { visibility:visible; }
  select { flex:1 1 0; min-width:0; max-width:220px; padding:2px 1px; border-radius:6px; font:inherit; color:var(--vscode-dropdown-foreground);
    background:var(--vscode-dropdown-background); border:1px solid var(--vscode-dropdown-border, var(--vscode-contrastBorder, transparent)); }
  button { font:inherit; cursor:pointer; border-radius:6px; padding:4px 12px;
    border:1px solid var(--vscode-button-border, var(--vscode-contrastBorder, transparent));
    color:var(--vscode-button-secondaryForeground); background:var(--vscode-button-secondaryBackground); }
  button.primary { color:var(--vscode-button-foreground); background:var(--vscode-button-background); }
  button:disabled { opacity:.5; cursor:default; }
  #menu button, .icon { border-color:transparent; }
  .switch { flex:none; display:flex; margin-left:auto; border-radius:6px;
    border:1px solid var(--vscode-contrastBorder, var(--vscode-widget-border, var(--vscode-panel-border))); }
  .switch button { padding:1px 5px; font-size:.9em; background:transparent; color:var(--vscode-descriptionForeground); border:0; }
  .switch button[aria-pressed="true"] { background:var(--vscode-badge-background); color:var(--vscode-badge-foreground);
    outline:1px solid var(--vscode-contrastActiveBorder, transparent); outline-offset:-1px; }
  #pty { flex:1; min-height:0; overflow:hidden; padding:4px 0 4px 8px; }
  #pty[hidden] { display:none; }
  #side-note { margin:6px 10px 0; text-align:center; font-size:.9em; color:var(--vscode-descriptionForeground); }
  :focus-visible { outline:1px solid var(--vscode-focusBorder); outline-offset:1px; }
  #agent { flex-grow:1.3; }
  #log { flex:1; overflow:auto; padding:4px 10px; }
  .msg { margin:0 0 10px; padding:8px 10px; border-radius:10px; white-space:pre-wrap; word-break:break-word;
    line-height:1.45; }
  .you { margin-left:24px; background:var(--vscode-button-background); color:var(--vscode-button-foreground);
    border:1px solid var(--vscode-contrastBorder, transparent); }
  .agent { padding:0 2px; }
  .md { white-space:normal; }
  .md > :first-child { margin-top:0; }
  .md > :last-child { margin-bottom:0; }
  .md p { margin:0 0 8px; white-space:pre-wrap; }
  .md h2, .md h3, .md h4, .md h5, .md h6 { margin:14px 0 6px; font-size:1.05em; line-height:1.3; }
  .md h2 { font-size:1.2em; }
  .md ul, .md ol { margin:0 0 8px; padding-left:20px; }
  .md li { margin:2px 0; }
  .md hr { border:0; border-top:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  .md blockquote { margin:0 0 8px; padding-left:10px; border-left:3px solid var(--vscode-textBlockQuote-border, var(--vscode-panel-border)); }
  .md code { font-family:var(--vscode-editor-font-family, monospace); font-size:.92em; padding:0 4px; border-radius:4px;
    background:var(--vscode-textCodeBlock-background, var(--vscode-editorWidget-background)); }
  .md a, .md button.link { color:var(--vscode-textLink-foreground); }
  .md button.link { padding:0; background:none; border-radius:0; text-align:left; }
  .md button.link:hover { text-decoration:underline; }
  .codeblock { margin:0 0 8px; border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius:8px; overflow:hidden; }
  .codehead { display:flex; justify-content:space-between; align-items:center; padding:2px 10px; font-size:.82em;
    color:var(--vscode-descriptionForeground); background:var(--vscode-editorWidget-background); }
  .codehead button { padding:0 8px; background:transparent; color:inherit; }
  .codeblock pre { margin:0; padding:8px 10px; overflow:auto; white-space:pre; background:var(--vscode-textCodeBlock-background, transparent); }
  .codeblock code { padding:0; background:none; }
  .tablewrap { margin:0 0 8px; overflow:auto; }
  .md table { border-collapse:collapse; }
  .md th, .md td { padding:4px 8px; text-align:left; vertical-align:top;
    border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  .md th { background:var(--vscode-editorWidget-background); }
  .error { border:1px solid var(--vscode-errorForeground); color:var(--vscode-errorForeground); }
  .notice { border:1px solid var(--vscode-editorWarning-foreground,#cca700); }
  .raw { margin:0 0 10px; color:var(--vscode-descriptionForeground); }
  .raw summary { cursor:pointer; }
  .raw > button { margin:4px 0; }
  .raw.errors-only .entry:not(.failed) { display:none; }
  .entry { padding:1px 0 1px 6px; border-left:2px solid transparent; font-size:.88em; }
  .entry > summary { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .entry.failed { border-left-color:var(--vscode-errorForeground); color:var(--vscode-errorForeground); }
  .entry .time { opacity:.7; }
  .raw pre { margin:4px 0 0; max-height:240px; overflow:auto; white-space:pre-wrap; word-break:break-all; font-size:.85em;
    padding:6px 8px; border-radius:6px; background:var(--vscode-textCodeBlock-background); color:var(--vscode-foreground); }
  #notice { display:flex; align-items:center; justify-content:space-between; gap:8px; margin:6px 10px 0; padding:6px 10px;
    border-radius:8px; border:1px solid var(--vscode-editorWarning-foreground, var(--vscode-panel-border)); }
  #notice[hidden] { display:none; }
  #notice button { flex:none; white-space:nowrap; }
  .empty { margin:16px 12px; text-align:center; color:var(--vscode-descriptionForeground); }
  .empty h2 { margin:0 0 6px; font-size:1.25em; font-weight:600; color:var(--vscode-foreground); }
  footer { padding:6px 8px; }
  .box { position:relative; border:1px solid var(--vscode-contrastBorder, var(--vscode-input-border, var(--vscode-widget-border, var(--vscode-panel-border))));
    border-radius:10px; background:var(--vscode-input-background); padding:6px; }
  .box:focus-within { border-color:var(--vscode-focusBorder); }
  textarea:focus-visible { outline:0; }
  textarea { display:block; width:100%; min-height:52px; resize:vertical; border:0; outline:0; margin:0 0 4px; padding:2px;
    background:transparent; color:var(--vscode-input-foreground); font:inherit; }
  .chips { display:flex; flex-wrap:wrap; gap:3px; margin-bottom:4px; }
  .chip { border:1px solid var(--vscode-contrastBorder, var(--vscode-widget-border, var(--vscode-panel-border))); border-radius:999px;
    padding:1px 7px; font-size:.85em; white-space:nowrap; background:transparent; color:var(--vscode-descriptionForeground); }
  .chip[aria-pressed="true"] { background:var(--vscode-badge-background); color:var(--vscode-badge-foreground);
    border-color:var(--vscode-contrastActiveBorder, transparent); }
  .row { display:flex; justify-content:space-between; align-items:center; gap:6px; }
  #fix { min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  #send { flex:none; min-width:64px; }
  #suggest { position:absolute; z-index:4; left:0; right:0; bottom:100%; margin-bottom:4px; max-height:180px; overflow:auto; padding:4px;
    border-radius:6px; background:var(--vscode-editorSuggestWidget-background, var(--vscode-editorWidget-background));
    color:var(--vscode-editorSuggestWidget-foreground, var(--vscode-foreground));
    border:1px solid var(--vscode-contrastBorder, var(--vscode-editorSuggestWidget-border, var(--vscode-widget-border, var(--vscode-panel-border)))); }
  .option { display:flex; justify-content:space-between; gap:8px; padding:2px 6px; border-radius:4px; cursor:pointer; }
  .option span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .option small { flex:none; color:inherit; opacity:.8; }
  .option[aria-selected="true"] { background:var(--vscode-editorSuggestWidget-selectedBackground, var(--vscode-list-activeSelectionBackground));
    color:var(--vscode-editorSuggestWidget-selectedForeground, var(--vscode-list-activeSelectionForeground));
    outline:1px solid var(--vscode-contrastActiveBorder, transparent); outline-offset:-1px; }
  #status { display:flex; gap:10px; padding:0 10px 5px; font-size:.82em; white-space:nowrap; overflow:hidden;
    color:var(--vscode-descriptionForeground); }
  #status span { flex:none; }
  #status span.model { flex:0 1 auto; min-width:0; overflow:hidden; text-overflow:ellipsis; }
  small { color:var(--vscode-descriptionForeground); }
  .step { margin:0 0 6px; border-radius:6px;
    border:1px solid var(--vscode-contrastBorder, var(--vscode-widget-border, var(--vscode-panel-border))); }
  .step > summary { display:flex; align-items:center; gap:6px; padding:3px 8px; cursor:pointer; list-style:none; font-size:.9em; }
  .step > summary::-webkit-details-marker { display:none; }
  .step > summary::before { content:""; flex:none; width:8px; height:8px; border-radius:50%; background:var(--vscode-progressBar-background); }
  .step > summary::after { content:"\\203A"; flex:none; color:var(--vscode-descriptionForeground); }
  .step[open] > summary::after { transform:rotate(90deg); }
  .step b { flex:none; max-width:45%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .target { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
    font-family:var(--vscode-editor-font-family, monospace); color:var(--vscode-descriptionForeground); }
  .state { flex:none; }
  .step.running > summary::before { animation:pulse 1s infinite alternate; }
  .step.ok > summary::before { background:var(--vscode-testing-iconPassed, var(--vscode-panel-border)); }
  .step.failed { border-color:var(--vscode-errorForeground); }
  .step.failed > summary::before { background:var(--vscode-errorForeground); }
  .step.failed .state { color:var(--vscode-errorForeground); }
  .body { padding:0 8px 6px; }
  .body > * { margin:4px 0 0; }
  .body pre, .diff { max-height:220px; overflow:auto; padding:4px 6px; border-radius:4px; white-space:pre-wrap; word-break:break-all;
    font-family:var(--vscode-editor-font-family, monospace); font-size:.85em;
    background:var(--vscode-textCodeBlock-background, var(--vscode-editorWidget-background)); }
  .diff .add { background:var(--vscode-diffEditor-insertedLineBackground, var(--vscode-diffEditor-insertedTextBackground)); }
  .diff .del { background:var(--vscode-diffEditor-removedLineBackground, var(--vscode-diffEditor-removedTextBackground)); }
  .diff .gap { color:var(--vscode-descriptionForeground); }
  .body button { font-size:.85em; padding:1px 8px; }
  .files { margin:0 0 10px; color:var(--vscode-descriptionForeground); }
  .files summary { cursor:pointer; }
  @keyframes pulse { to { opacity:.25; } }
  @media (prefers-reduced-motion: reduce) { .step.running > summary::before { animation:none; } }
  .map { display:block; width:100%; max-width:520px; margin-top:4px; }
  .map line { stroke:var(--vscode-widget-border, var(--vscode-panel-border)); }
  .map circle { fill:var(--vscode-progressBar-background); }
  .map .edit circle { fill:var(--vscode-editorWarning-foreground, var(--vscode-panel-border)); }
  .map text { fill:var(--vscode-foreground); font-size:11px; }
  .map g[role="button"] { cursor:pointer; }
  [hidden] { display:none !important; }
  #past { flex:1; min-height:0; display:flex; flex-direction:column; gap:6px; padding:8px 10px; }
  #past input { width:100%; padding:4px 8px; border-radius:6px; font:inherit; color:var(--vscode-input-foreground);
    background:var(--vscode-input-background); border:1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
  #past-list { flex:1; overflow:auto; }
  .session { display:block; width:100%; margin:0 0 4px; padding:6px 8px; text-align:left; background:transparent;
    color:var(--vscode-foreground); border:1px solid var(--vscode-contrastBorder, var(--vscode-widget-border, var(--vscode-panel-border))); }
  .session:hover { background:var(--vscode-list-hoverBackground); }
  .session span, .session small { display:block; overflow-wrap:anywhere; }
  .banner { margin:0 0 10px; text-align:center; overflow-wrap:anywhere; color:var(--vscode-descriptionForeground); }
  .banner.locked { color:var(--vscode-errorForeground); }
  .earlier { display:block; margin:0 auto 10px; }
</style>
</head>
<body>
<header>
  <div class="bar">
    <h1 id="title">New conversation</h1>
    <button id="past-button" class="icon" aria-pressed="false" aria-label="History" title="History: past Claude Code sessions"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01"/></svg></button>
    <button id="clear" class="icon" aria-label="New conversation" title="New conversation"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg></button>
    <span class="menuwrap" id="menuwrap">
      <button id="more" class="icon" aria-haspopup="menu" aria-expanded="false" aria-controls="menu" aria-label="More actions" title="More actions"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h.01M8 8h.01M12.5 8h.01"/></svg></button>
      <div id="menu" role="menu" aria-label="More actions" hidden>
        <button id="setup" role="menuitem" tabindex="-1" title="Set up agents: where they are installed, their arguments, your own commands">Set up agents</button>
        <button id="popout" role="menuitem" tabindex="-1" title="Open in a new window">Pop out</button>
        <button id="verbose" role="menuitemcheckbox" tabindex="-1" aria-checked="false" title="Show the command sent and every event that comes back"><span>Verbose</span><span class="check" aria-hidden="true">&#10003;</span></button>
        <button id="claude-folder" role="menuitem" tabindex="-1" title="Skills, agents, commands and settings in .claude">Claude folder</button>
      </div>
    </span>
  </div>
  <div class="bar">
    <select id="agent" aria-label="Agent">
      <option value="claude">Claude Code</option>
      <option value="codex">Codex CLI</option>
      <option value="copilot">Copilot CLI</option>
      <option value="api">API model</option>
    </select>
    <select id="mode" aria-label="Mode">
      <option value="read">Read only</option>
      <option value="auto">Auto edit</option>
      <option value="full">Full access</option>
    </select>
    <span class="switch" role="group" aria-label="Where this conversation is live">
      <button id="side-chat" aria-pressed="true" title="Carry on here in the chat">Chat</button>
      <button id="terminal" aria-pressed="false" title="Open the agent's own terminal. Claude Code continues this conversation there">Terminal</button>
    </span>
  </div>
</header>
<div id="notice" role="status" hidden><span id="notice-text"></span><button id="notice-setup">Set up</button></div>
<div id="side-note" role="status" hidden></div>
<div id="log" role="log" aria-live="polite">
  <div class="empty"><h2>What should we work on?</h2><p>Pick what to attach below. Type / for commands and skills.</p><small><b>Read only</b> changes nothing. <b>Auto edit</b> changes project files. <b>Full access</b> runs anything.</small></div>
</div>
<div id="pty" aria-label="Terminal" hidden></div>
<div id="past" hidden>
  <input id="past-query" type="search" placeholder="Search messages" aria-label="Search past sessions">
  <div class="row">
    <button id="past-all" class="chip" aria-pressed="false">All projects</button>
    <button id="past-folder" class="chip">Choose folder</button>
  </div>
  <small id="past-status" role="status"></small>
  <div id="past-list"></div>
</div>
<footer id="composer">
  <div class="box">
    <div id="suggest" role="listbox" aria-label="Commands and skills" hidden></div>
    <div class="chips" role="group" aria-label="Attach as context">
      <button class="chip" data-context="terminal" aria-pressed="false">Terminal</button>
      <button class="chip" data-context="problems" aria-pressed="false">Problems</button>
      <button class="chip" data-context="selection" aria-pressed="false">Selection</button>
      <button class="chip" data-context="diff" aria-pressed="false">Git diff</button>
    </div>
    <textarea id="input" placeholder="Ask anything, or / for commands" aria-label="Message" aria-controls="suggest" aria-autocomplete="list"></textarea>
    <div class="row">
      <button id="fix" title="Hand the message and context to the agent in a new terminal">Fix in terminal</button>
      <button id="send" class="primary" title="Send (Enter)">Send</button>
    </div>
  </div>
</footer>
<div id="status" role="status" aria-label="Conversation details" hidden></div>
${links}
<script nonce="${nonce}">
${MARKDOWN_SCRIPT}
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $("log"), input = $("input"), agent = $("agent"), mode = $("mode");
  const empty = log.innerHTML;
  const chips = [...document.querySelectorAll(".chip[data-context]")];
  const SVG = "http://www.w3.org/2000/svg";
  // One "turn" is the current reply: text and tool steps, in the order they arrive.
  let turn, busy = false, locked = false;
  const context = () => chips.filter((c) => c.getAttribute("aria-pressed") === "true").map((c) => c.dataset.context);
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const draw = (tag, attrs, parent) => {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.appendChild(el);
    return el;
  };
  const scroll = () => (log.scrollTop = log.scrollHeight);
  function add(el) { log.querySelector(".empty")?.remove(); log.appendChild(el); scroll(); return el; }
  // One button: it sends, and while a reply is running it stops it.
  function setBusy(value) {
    busy = value;
    const send = $("send");
    send.textContent = value ? "Stop" : "Send";
    send.title = value ? "Stop the reply" : "Send (Enter)";
    send.className = value ? "" : "primary";
    send.disabled = !value && locked;
    updateSide();
  }

  // Which side of a Claude Code conversation is live. Only that side writes to it.
  let side = "chat", terminalOpen = false, handedOver = "", embedded = false;
  // The terminal inside the panel. Output that arrives before it is first shown waits in "early".
  let screen, fitter, early = "";
  const cssValue = (name) => getComputedStyle(document.body).getPropertyValue(name).trim();
  function terminalColours() {
    const colours = {
      background: cssValue("--vscode-terminal-background") || cssValue("--vscode-sideBar-background") || cssValue("--vscode-editor-background"),
      foreground: cssValue("--vscode-terminal-foreground") || cssValue("--vscode-foreground"),
      cursor: cssValue("--vscode-terminalCursor-foreground") || cssValue("--vscode-foreground"),
      selectionBackground: cssValue("--vscode-terminal-selectionBackground")
    };
    ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"].forEach((n) => {
      const title = n[0].toUpperCase() + n.slice(1);
      colours[n] = cssValue("--vscode-terminal-ansi" + title);
      colours["bright" + title] = cssValue("--vscode-terminal-ansiBright" + title);
    });
    Object.keys(colours).forEach((k) => { if (!colours[k]) delete colours[k]; });
    return colours;
  }
  function fitScreen() {
    if (!screen || $("pty").hidden) return;
    fitter.fit();
    vscode.postMessage({ type: "ptyResize", cols: screen.cols, rows: screen.rows });
  }
  function openScreen() {
    if (screen || !window.Terminal) return;
    screen = new window.Terminal({
      cursorBlink: true,
      scrollback: 5000,
      fontFamily: cssValue("--vscode-editor-font-family") || "monospace",
      fontSize: parseInt(cssValue("--vscode-editor-font-size"), 10) || 13,
      theme: terminalColours()
    });
    fitter = new window.FitAddon.FitAddon();
    screen.loadAddon(fitter);
    screen.open($("pty"));
    screen.onData((data) => vscode.postMessage({ type: "ptyInput", data }));
    // Ctrl+C copies when something is selected and interrupts when nothing is. Ctrl+V is left to the browser.
    screen.attachCustomKeyEventHandler((e) => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey)) return true;
      if (key === "v") return false;
      if (key !== "c" || !screen.hasSelection()) return true;
      if (e.type === "keydown") navigator.clipboard.writeText(screen.getSelection());
      return false;
    });
    new ResizeObserver(fitScreen).observe($("pty"));
    screen.write(early);
    early = "";
  }
  function onPty(data) {
    if (data.reset) {
      early = "";
      if (screen) screen.reset();
    }
    if (screen) screen.write(data.data);
    else early = (early + data.data).slice(-200000);
  }
  function updateSide() {
    const claude = agent.value === "claude";
    const away = side === "terminal";
    $("side-chat").hidden = !claude;
    $("side-chat").setAttribute("aria-pressed", String(!away));
    $("terminal").setAttribute("aria-pressed", String(claude && away));
    $("terminal").disabled = claude && busy;
    $("side-note").hidden = !(claude && (away || terminalOpen));
    $("side-note").textContent = away
      ? "Live in the terminal. Choose Chat to see what happened there and carry on here."
      : "The terminal is still open. Sending a message here closes it.";
    $("composer").hidden = away || pastOpen();
    const panel = embedded && claude && away && !pastOpen();
    const appeared = panel && $("pty").hidden;
    $("pty").hidden = !panel;
    log.hidden = panel || pastOpen();
    if (panel) $("side-note").hidden = true;
    if (appeared) {
      openScreen();
      fitScreen();
      if (screen) screen.focus();
    }
    agent.disabled = away;
    mode.disabled = away || isCustom();
    drawStatus();
  }
  function onSide(data) {
    side = data.side;
    terminalOpen = data.open;
    embedded = !!data.embedded;
    if (side === "terminal") {
      agent.value = "claude";
      // What was handed to the terminal leaves the box only once it has gone there.
      if (handedOver && input.value.trim() === handedOver) input.value = "";
    }
    handedOver = "";
    updateSide();
  }
  const isCustom = () => !!agentList.find((x) => x.id === agent.value)?.custom;

  const openFile = (file) => vscode.postMessage({ type: "open", file });
  // A tool call as a card: its name, what it works on and how it went. The details open below.
  function stepCard(e) {
    const card = make("details", "step running");
    const space = e.label.indexOf(" ");
    const name = space < 0 ? e.label : e.label.slice(0, space);
    const rest = space < 0 ? "" : e.label.slice(space + 1);
    const head = make("summary");
    head.title = e.file || e.label;
    const state = make("small", "state", "running");
    head.append(make("b", "", name), make("span", "target", e.file ? e.file.split(/[\\\\/]/).pop() : rest), state);
    const body = make("div", "body");
    if (e.file) {
      const open = make("button", "", "Open file");
      open.title = e.file;
      open.onclick = () => openFile(e.file);
      body.append(open);
    }
    if (e.input) body.append(make("pre", "", e.input));
    if (e.diff) {
      const diff = make("div", "diff");
      e.diff.forEach((line) => {
        const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : line[0] === "@" ? "gap" : "";
        diff.append(make("div", kind, kind === "gap" ? line.slice(1) || "…" : line || " "));
      });
      body.append(diff);
      card.open = true;
    }
    if (!e.input && !e.diff) body.append(make("pre", "", e.file || rest || name));
    card.append(head, body);
    return { card, state, body };
  }

  function endStep(row, status, word) {
    row.card.className = status;
    row.state.textContent = word;
  }

  // A small map: the agent on the left, one branch for each file it read or edited.
  function drawMap() {
    if (!turn.map) {
      turn.summary = make("summary");
      turn.map = document.createElementNS(SVG, "svg");
      turn.map.setAttribute("class", "map");
      turn.map.setAttribute("aria-label", "Files the agent touched");
      turn.card = make("details", "files");
      turn.card.append(turn.summary, turn.map);
    }
    turn.summary.textContent = turn.files.size + (turn.files.size === 1 ? " file touched" : " files touched");
    const files = [...turn.files].slice(-12);
    turn.map.replaceChildren();
    if (!files.length) return;
    const height = Math.max(40, files.length * 22 + 8), middle = height / 2;
    turn.map.setAttribute("viewBox", "0 0 320 " + height);
    files.forEach(([file, action], i) => {
      const y = 15 + i * 22 + (height - 8 - files.length * 22) / 2;
      const g = draw("g", { class: action, role: "button", tabindex: "0" }, turn.map);
      draw("line", { x1: 18, y1: middle, x2: 96, y2: y }, g);
      draw("circle", { cx: 100, cy: y, r: 4 }, g);
      const name = file.split(/[\\\\/]/).pop();
      draw("text", { x: 110, y: y + 4 }, g).textContent = (action === "edit" ? "edited " : "read ") + name;
      draw("title", {}, g).textContent = file;
      g.onclick = () => vscode.postMessage({ type: "open", file });
      g.onkeydown = (e) => { if (e.key === "Enter") g.onclick(); };
    });
    draw("circle", { cx: 16, cy: middle, r: 8 }, turn.map);
  }

  function clearNotice() {
    turn?.notice?.remove();
    if (turn) turn.notice = undefined;
  }

  function onEvent(e) {
    if (e.kind === "meta") return onMeta(e);
    if (!turn) return;
    clearNotice();
    if (e.kind === "text") {
      if (!turn.text) turn.text = { el: add(make("div", "msg agent md")), raw: "" };
      turn.text.raw += e.text;
      turn.said = true;
      renderMarkdown(turn.text.el, turn.text.raw, openFile);
    } else if (e.kind === "step") {
      if (!turn.steps.has(e.id)) {
        turn.text = undefined; // what the agent says next goes below this step
        const row = stepCard(e);
        add(row.card);
        turn.steps.set(e.id, row);
        if (e.file && (e.action === "read" || e.action === "edit")) {
          if (turn.files.get(e.file) !== "edit") turn.files.set(e.file, e.action);
          drawMap();
        }
      }
    } else if (e.kind === "stepDone") {
      const row = turn.steps.get(e.id);
      if (row) {
        endStep(row, "step " + (e.ok ? "ok" : "failed"), e.ok ? "done" : "failed");
        if (e.output) row.body.append(make("pre", "", e.output));
      }
    } else if (e.kind === "error") {
      turn.text = undefined;
      add(make("div", "msg error", e.message));
      turn.said = true;
    }
    if (turn.wait) log.appendChild(turn.wait); // stays at the end while the agent works
    scroll();
  }

  // Verbose mode: one collapsed entry per event, everything drawn as plain text.
  const MAX_ENTRIES = 500;
  function onRaw(item) {
    if (!turn.traffic) {
      const box = make("details", "raw");
      const title = make("summary", "", "Verbose");
      const only = make("button", "chip", "Errors only");
      only.setAttribute("aria-pressed", "false");
      only.onclick = () => {
        const on = only.getAttribute("aria-pressed") !== "true";
        only.setAttribute("aria-pressed", String(on));
        box.className = on ? "raw errors-only" : "raw";
      };
      const list = make("div", "entries");
      box.append(title, only, list);
      add(box);
      turn.traffic = { box, title, list, events: 0, errors: 0 };
    }
    const traffic = turn.traffic;
    const row = make("details", item.error ? "entry failed" : "entry");
    const head = make("summary");
    head.append(make("span", "time", item.time + " "), make("b", "", item.kind + " "), make("span", "", item.summary));
    const copy = make("button", "copy", "Copy");
    copy.onclick = () => navigator.clipboard.writeText(item.full || item.body);
    row.append(head, copy, make("pre", "", item.body));
    traffic.list.appendChild(row);
    if (traffic.list.children.length > MAX_ENTRIES) traffic.list.children[0].remove();
    traffic.events++;
    if (item.error) traffic.errors++;
    traffic.title.textContent = "Verbose · " + traffic.events + " events" + (traffic.errors ? " · " + traffic.errors + " errors" : "");
    log.appendChild(turn.wait);
    scroll();
  }

  // The log of a turn goes below everything the turn produced.
  function tuck() {
    if (turn?.traffic) add(turn.traffic.box);
  }

  function finish(note, review) {
    if (!turn) return;
    clearNotice();
    turn.wait?.remove();
    turn.steps.forEach((row) => { if (row.card.className === "step running") endStep(row, "step", ""); });
    if (turn.card) add(turn.card);
    if (note || (!turn.said && !turn.steps.size)) add(make("div", "msg agent", note || "No output."));
    if (review && [...turn.files.values()].includes("edit")) {
      const button = add(make("button", "", "Review changes"));
      button.onclick = () => vscode.postMessage({ type: "review" });
    }
    tuck();
    turn = undefined;
  }

  function send() {
    const text = input.value.trim();
    if (!text || busy || locked) return;
    closeSuggest();
    setBusy(true);
    vscode.postMessage({ type: "send", text, agent: agent.value, mode: mode.value, context: context() });
    input.value = "";
  }
  $("send").onclick = (e) => {
    if (!busy) return send();
    // The second click of a double click on Send must not stop what the first one started.
    if (!(e && e.detail > 1)) vscode.postMessage({ type: "stop" });
  };

  // Suggestions for "/": the names of the commands and skills in the .claude folders.
  let names, wanted = false, matches = [], active = 0;
  const typedCommand = () => /^\\/([\\w:.-]*)$/.exec(input.value);
  function closeSuggest() {
    names = undefined;
    wanted = false;
    matches = [];
    $("suggest").hidden = true;
    input.setAttribute("aria-activedescendant", "");
  }
  function choose(name) {
    input.value = "/" + name + " ";
    closeSuggest();
    input.focus();
  }
  function drawSuggest() {
    const typed = typedCommand();
    if (!typed || agent.value !== "claude") return closeSuggest();
    if (!names) {
      if (!wanted) {
        wanted = true;
        vscode.postMessage({ type: "commands" });
      }
      return;
    }
    const query = typed[1].toLowerCase();
    const starts = (n) => (n.name.toLowerCase().startsWith(query) ? 0 : 1);
    matches = names
      .filter((n) => n.name.toLowerCase().includes(query))
      .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name));
    active = Math.min(active, Math.max(0, matches.length - 1));
    const list = $("suggest");
    list.textContent = "";
    matches.forEach((n, i) => {
      const option = make("div", "option");
      option.id = "option-" + i;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", String(i === active));
      option.append(make("span", "", "/" + n.name), make("small", "", n.scope + " " + n.kind));
      // Keeps the focus, and the cursor, in the message box.
      option.onmousedown = (e) => e.preventDefault();
      option.onclick = () => choose(n.name);
      list.appendChild(option);
    });
    if (!names.length) list.appendChild(make("small", "", "No commands or skills in your .claude folders."));
    list.hidden = !matches.length && !!names.length;
    input.setAttribute("aria-activedescendant", matches.length ? "option-" + active : "");
    list.children[active]?.scrollIntoView?.({ block: "nearest" });
  }
  // Returns true when the key was used by the suggestions.
  function suggestKey(e) {
    if ($("suggest").hidden) return false;
    if (e.key === "Escape") {
      closeSuggest();
      return true;
    }
    if (!matches.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      active = (active + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length;
      drawSuggest();
      return true;
    }
    if ((e.key === "Enter" && !e.shiftKey && !e.isComposing) || (e.key === "Tab" && !e.shiftKey)) {
      // A name typed in full is sent by Enter, not completed again.
      if (e.key === "Enter" && matches[active].name === typedCommand()?.[1]) return false;
      choose(matches[active].name);
      return true;
    }
    return false;
  }
  input.oninput = () => { active = 0; drawSuggest(); };
  input.onblur = () => closeSuggest();

  // The menu: arrows move between its items, Escape returns to the button.
  const items = () => ["setup", "popout", "verbose", "claude-folder"].map($);
  function showMenu(on, from) {
    $("menu").hidden = !on;
    $("more").setAttribute("aria-expanded", String(on));
    if (on) items()[from || 0].focus();
  }
  $("more").onclick = () => showMenu($("menu").hidden);
  $("more").onkeydown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); showMenu(true, e.key === "ArrowUp" ? 3 : 0); }
  };
  $("menu").onkeydown = (e) => {
    const list = items();
    const at = list.indexOf(document.activeElement);
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: (at + list.length - 1) % list.length, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); list[to].focus(); }
    else if (e.key === "Escape") { e.preventDefault(); showMenu(false); $("more").focus(); }
  };
  $("menuwrap").addEventListener("focusout", (e) => { if (!$("menuwrap").contains(e.relatedTarget)) showMenu(false); });
  // Runs the item, closes the menu and puts the focus back on its button.
  function item(id, message) {
    $(id).onclick = () => {
      showMenu(false);
      $("more").focus();
      vscode.postMessage(message());
    };
  }
  item("setup", () => ({ type: "configure" }));
  item("popout", () => ({ type: "popout" }));
  item("verbose", () => ({ type: "verbose", on: $("verbose").getAttribute("aria-checked") !== "true" }));
  item("claude-folder", () => ({ type: "claudeFolder" }));
  $("notice-setup").onclick = () => vscode.postMessage({ type: "configure" });

  // The status line: only what the agent itself reported.
  const status = {};
  let replying = "";
  const short = (n) => (n < 1000 ? String(n) : (n / 1000).toFixed(n < 100000 ? 1 : 0) + "k");
  function onMeta(e) {
    const known = (status[replying || agent.value] ||= {});
    if (e.session && e.session !== known.session) known.tokens = undefined;
    for (const key of ["model", "session", "tokens"]) if (e[key]) known[key] = e[key];
    drawStatus();
  }
  function drawStatus() {
    const known = status[agent.value] || {};
    const line = $("status");
    line.textContent = "";
    const part = (cls, text, title) => {
      const el = make("span", cls, text);
      el.title = title;
      line.appendChild(el);
    };
    if (known.model) part("model", known.model, "Model: " + known.model);
    if (known.session) part("", "session " + known.session.slice(0, 8), "Session id: " + known.session);
    if (known.tokens) {
      const t = known.tokens;
      part("", short(t.input) + " in · " + short(t.output) + " out", "Tokens used by the last reply: " + t.input + " in (cached included), " + t.output + " out");
    }
    line.hidden = !line.children.length || pastOpen();
  }
  const forget = () => Object.keys(status).forEach((key) => delete status[key]);
  const setTitle = (text) => {
    $("title").textContent = text || "New conversation";
    $("title").title = text || "";
    titled = !!text;
  };
  let titled = false;
  $("clear").onclick = () => vscode.postMessage({ type: "clear" });
  $("fix").onclick = () => vscode.postMessage({ type: "fix", text: input.value.trim(), agent: agent.value, context: context() });
  $("terminal").onclick = () => {
    const text = input.value.trim();
    vscode.postMessage({ type: "terminal", text, agent: agent.value, mode: mode.value, context: context() });
    if (agent.value === "claude") handedOver = text;
    else input.value = "";
  };
  $("side-chat").onclick = () => vscode.postMessage({ type: "chat" });
  // Past sessions. The extension reads them; the page only names one it was given.
  let asked = 0, typing;
  const pastOpen = () => $("past-button").getAttribute("aria-pressed") === "true";
  function showPast(on) {
    $("past-button").setAttribute("aria-pressed", String(on));
    $("past").hidden = !on;
    log.hidden = on;
    $("composer").hidden = on || side === "terminal";
    closeSuggest();
    drawStatus();
    updateSide();
    if (on) {
      askSessions();
      $("past-query").focus();
    } else {
      clearTimeout(typing);
      vscode.postMessage({ type: "historyClose" });
    }
  }
  function askSessions() {
    clearTimeout(typing);
    const all = $("past-all").getAttribute("aria-pressed") === "true";
    vscode.postMessage({ type: "history", seq: ++asked, query: $("past-query").value || "", all });
  }
  function sessionRow(s) {
    const row = make("button", "session");
    row.title = s.cwd;
    const facts = [new Date(s.modified).toLocaleString(), s.count + (s.count === 1 ? " message" : " messages")];
    if (s.project) facts.push(s.project);
    row.append(make("span", "", s.title), make("small", "", facts.join(" · ")));
    if (s.snippet) row.append(make("small", "snippet", s.snippet));
    row.onclick = () => {
      showPast(false);
      vscode.postMessage({ type: "openSession", id: s.id });
    };
    return row;
  }
  let listed = 0;
  function onSessions(data) {
    if (data.seq !== asked) return;
    const list = $("past-list");
    if (data.reset) {
      list.textContent = "";
      listed = 0;
    }
    data.rows.forEach((s) => list.appendChild(sessionRow(s)));
    listed += data.rows.length;
    $("past-folder").title = data.folder;
    let status = data.note;
    if (!data.done) status = "Reading sessions... " + data.looked + " of " + data.total;
    else if (!listed) {
      status = $("past-query").value ? "No session has all of these words." : "No sessions found in " + data.folder + ". Use Choose folder to pick your .claude folder.";
      if (!data.all) status += " All projects is off.";
    }
    $("past-status").textContent = status;
  }
  $("past-button").onclick = () => showPast(!pastOpen());
  $("past-query").oninput = () => { clearTimeout(typing); typing = setTimeout(askSessions, 250); };
  $("past-query").onkeydown = (e) => { if (e.key === "Escape") showPast(false); };
  $("past-all").onclick = () => {
    $("past-all").setAttribute("aria-pressed", String($("past-all").getAttribute("aria-pressed") !== "true"));
    askSessions();
  };
  $("past-folder").onclick = () => vscode.postMessage({ type: "chooseFolder" });

  // Draws a past conversation the way it looked when it happened.
  function onHistory(data) {
    const fromEnd = log.scrollHeight - log.scrollTop;
    const again = !!log.querySelector(".banner");
    log.textContent = "";
    turn = undefined;
    forget();
    replying = "claude";
    if (data.session) onMeta({ session: data.session });
    setTitle(data.title);
    locked = !!data.readOnly;
    setBusy(false);
    add(make("div", "banner", data.title + (data.cwd ? " · " + data.cwd : "")));
    if (data.readOnly) add(make("div", "banner locked", data.readOnly));
    if (data.earlier) {
      const more = add(make("button", "earlier", "Show earlier"));
      more.onclick = () => vscode.postMessage({ type: "earlier" });
    }
    const end = () => {
      if (turn) finish();
    };
    const start = () => ({ steps: new Map(), files: new Map(), said: true });
    data.items.forEach((item) => {
      if (item.user !== undefined) {
        end();
        add(make("div", "msg you", item.user));
        turn = start();
      } else {
        turn = turn || start();
        onEvent(item.event);
      }
    });
    end();
    replying = "";
    // Show earlier keeps the place; a conversation just opened starts at its end.
    if (again && data.keep) log.scrollTop = log.scrollHeight - fromEnd;
    else scroll();
  }

  // The list comes from the extension: the built-in agents plus any the person defined in Settings.
  let agentList = [];
  function showAgents(list, selected) {
    agentList = list;
    const current = selected || agent.value;
    agent.textContent = "";
    list.forEach((a) => {
      const o = make("option", "", a.label + (a.missing ? " (not found)" : ""));
      o.value = a.id;
      agent.appendChild(o);
    });
    if (list.some((a) => a.id === current)) agent.value = current;
    updateAgent();
  }
  function updateAgent() {
    const a = agentList.find((x) => x.id === agent.value);
    $("notice").hidden = !(a && a.missing);
    if (a && a.missing) $("notice-text").textContent = a.label + " was not found on this computer.";
    mode.title = a && a.custom ? "A custom agent runs the command you defined. The mode does not apply." : "";
    closeSuggest();
    updateSide();
  }
  agent.onchange = () => { updateAgent(); vscode.postMessage({ type: "agent", agent: agent.value }); };
  chips.forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"))));
  input.onkeydown = (e) => {
    if (suggestKey(e)) return e.preventDefault();
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  };
  window.addEventListener("message", ({ data }) => {
    if (data.type === "init") showAgents(data.agents, data.agent);
    if (data.type === "agents") showAgents(data.agents, data.selected);
    if (data.type === "sessions") onSessions(data);
    if (data.type === "folderChanged") {
      closeSuggest();
      if (pastOpen()) askSessions();
    }
    if (data.type === "commands" && wanted) {
      names = data.items;
      drawSuggest();
    }
    if (data.type === "history") onHistory(data);
    if (data.type === "side") onSide(data);
    if (data.type === "pty") onPty(data);
    if (data.type === "user") {
      add(make("div", "msg you", data.text));
      if (!titled) setTitle(data.text.split("\\n")[0].slice(0, 120));
      replying = data.agent || "";
      turn = { steps: new Map(), files: new Map() };
      turn.wait = add(make("small", "", "Working..."));
      setBusy(true);
    }
    if (data.type === "event") onEvent(data.event);
    if (data.type === "raw" && turn) onRaw(data.entry);
    if (data.type === "verbose" || data.type === "init") $("verbose").setAttribute("aria-checked", String(!!data.verbose || !!data.on));
    if (data.type === "notice" && turn) {
      turn.notice = add(make("div", "msg notice", data.message));
      log.appendChild(turn.wait);
      scroll();
    }
    if (data.type === "done") { finish(data.note, data.review); setBusy(false); }
    if (data.type === "error") { clearNotice(); turn?.wait?.remove(); tuck(); turn = undefined; add(make("div", "msg error", data.message)); setBusy(false); }
    if (data.type === "cleared") { log.innerHTML = empty; turn = undefined; locked = false; forget(); setTitle(""); setBusy(false); }
  });
  vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
