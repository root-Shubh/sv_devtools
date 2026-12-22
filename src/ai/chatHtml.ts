// HTML for the chat view. Uses VS Code theme colours, so it follows light, dark and high contrast.
import { MARKDOWN_SCRIPT } from "./markdownClient";

export function buildChatHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body { margin:0; height:100vh; display:flex; flex-direction:column; font-family:var(--vscode-font-family);
    font-size:var(--vscode-font-size); color:var(--vscode-foreground); }
  header { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:4px 6px; padding:6px 10px; }
  header button { background:transparent; color:var(--vscode-descriptionForeground); padding:1px 8px; font-size:.9em; }
  header button:hover { background:var(--vscode-toolbar-hoverBackground); color:var(--vscode-foreground); }
  header button[aria-pressed="true"]:not(.chip) { background:var(--vscode-badge-background); color:var(--vscode-badge-foreground); }
  #side-note { margin:6px 10px 0; text-align:center; font-size:.9em; color:var(--vscode-descriptionForeground); }
  select { flex:1 1 40%; min-width:0; padding:3px 6px; border-radius:6px; color:var(--vscode-dropdown-foreground);
    background:var(--vscode-dropdown-background); border:1px solid var(--vscode-dropdown-border); }
  button { font:inherit; cursor:pointer; border:0; border-radius:6px; padding:5px 12px;
    color:var(--vscode-button-secondaryForeground); background:var(--vscode-button-secondaryBackground); }
  button.primary { color:var(--vscode-button-foreground); background:var(--vscode-button-background); }
  button:disabled { opacity:.5; cursor:default; }
  :focus-visible { outline:1px solid var(--vscode-focusBorder); outline-offset:2px; }
  #log { flex:1; overflow:auto; padding:4px 10px; }
  .msg { margin:0 0 10px; padding:8px 10px; border-radius:10px; white-space:pre-wrap; word-break:break-word;
    line-height:1.45; }
  .you { margin-left:24px; background:var(--vscode-button-background); color:var(--vscode-button-foreground); }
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
  .empty { margin:16px 12px; text-align:center; color:var(--vscode-descriptionForeground); }
  .empty h2 { margin:0 0 6px; font-size:1.25em; font-weight:600; color:var(--vscode-foreground); }
  header { border-bottom:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  footer { padding:8px 10px 10px; }
  .box { border:1px solid var(--vscode-input-border, var(--vscode-widget-border, var(--vscode-panel-border))); border-radius:10px;
    background:var(--vscode-input-background); padding:8px; }
  .box:focus-within { border-color:var(--vscode-focusBorder); }
  textarea { width:100%; min-height:56px; resize:vertical; border:0; outline:0; background:transparent;
    color:var(--vscode-input-foreground); font:inherit; }
  .chips { display:flex; flex-wrap:wrap; gap:4px; margin-bottom:6px; }
  .chip { border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius:999px; padding:2px 9px; font-size:.85em;
    background:transparent; color:var(--vscode-descriptionForeground); }
  .chip[aria-pressed="true"] { background:var(--vscode-badge-background); color:var(--vscode-badge-foreground); }
  .row { display:flex; justify-content:space-between; align-items:center; gap:6px; }
  small { color:var(--vscode-descriptionForeground); }
  .step { position:relative; margin:0 0 6px; padding:0 0 0 18px; font-family:var(--vscode-editor-font-family, monospace);
    font-size:.88em; word-break:break-all; color:var(--vscode-descriptionForeground); }
  .step::before { content:""; position:absolute; left:2px; top:.4em; width:8px; height:8px; border-radius:50%;
    background:var(--vscode-progressBar-background); }
  .step b { color:var(--vscode-foreground); }
  .step.running::before { animation:pulse 1s infinite alternate; }
  .step.ok::before { background:var(--vscode-testing-iconPassed, var(--vscode-panel-border)); }
  .step.failed::before { background:var(--vscode-errorForeground); }
  .files { margin:0 0 10px; color:var(--vscode-descriptionForeground); }
  .files summary { cursor:pointer; }
  @keyframes pulse { to { opacity:.25; } }
  @media (prefers-reduced-motion: reduce) { .step.running::before { animation:none; } }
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
    color:var(--vscode-foreground); border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  .session:hover { background:var(--vscode-list-hoverBackground); }
  .session span, .session small { display:block; overflow-wrap:anywhere; }
  .banner { margin:0 0 10px; text-align:center; overflow-wrap:anywhere; color:var(--vscode-descriptionForeground); }
  .banner.locked { color:var(--vscode-errorForeground); }
  .earlier { display:block; margin:0 auto 10px; }
</style>
</head>
<body>
<header>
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
  <button id="setup" title="Set up agents: where they are installed, their arguments, your own commands">Set up</button>
  <span role="group" aria-label="Where this conversation is live">
    <button id="side-chat" aria-pressed="true" title="Carry on here in the chat">Chat</button>
    <button id="terminal" aria-pressed="false" title="Open the agent's own terminal. Claude Code continues this conversation there">Terminal</button>
  </span>
  <button id="verbose" class="chip" aria-pressed="false" title="Show the command sent and every event that comes back">Verbose</button>
  <button id="popout" title="Open in a new window">Pop out</button>
  <button id="past-button" class="chip" aria-pressed="false" title="Past Claude Code sessions">History</button>
  <button id="clear">New</button>
</header>
<div id="notice" role="status" hidden><span id="notice-text"></span><button id="notice-setup">Set up</button></div>
<div id="side-note" role="status" hidden></div>
<div id="log" role="log" aria-live="polite">
  <div class="empty"><h2>What should we work on?</h2><p>Pick what to attach below.</p><small><b>Read only</b> changes nothing. <b>Auto edit</b> changes project files. <b>Full access</b> runs anything.</small></div>
</div>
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
    <div class="chips">
      <button class="chip" data-context="terminal" aria-pressed="false">Terminal</button>
      <button class="chip" data-context="problems" aria-pressed="false">Problems</button>
      <button class="chip" data-context="selection" aria-pressed="false">Selection</button>
      <button class="chip" data-context="diff" aria-pressed="false">Git diff</button>
    </div>
    <textarea id="input" placeholder="Ask anything (Enter to send)" aria-label="Message"></textarea>
    <div class="row">
      <button id="fix">Fix in terminal</button>
      <span><button id="stop" disabled>Stop</button> <button id="send" class="primary">Send</button></span>
    </div>
  </div>
</footer>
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
  function setBusy(value) { busy = value; $("send").disabled = value || locked; $("stop").disabled = !value; updateSide(); }

  // Which side of a Claude Code conversation is live. Only that side writes to it.
  let side = "chat", terminalOpen = false, handedOver = "";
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
    agent.disabled = away;
    mode.disabled = away || isCustom();
  }
  function onSide(data) {
    side = data.side;
    terminalOpen = data.open;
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
  // The tool's name stands out from what it was given.
  function stepRow(label) {
    const row = make("div", "step running");
    const space = label.indexOf(" ");
    row.append(make("b", "", space < 0 ? label : label.slice(0, space)), make("span", "", space < 0 ? "" : label.slice(space)));
    return row;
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
      const name = file.split(/[\\/]/).pop();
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
        turn.steps.set(e.id, add(stepRow(e.label)));
        if (e.file && (e.action === "read" || e.action === "edit")) {
          if (turn.files.get(e.file) !== "edit") turn.files.set(e.file, e.action);
          drawMap();
        }
      }
    } else if (e.kind === "stepDone") {
      const row = turn.steps.get(e.id);
      if (row) row.className = "step " + (e.ok ? "ok" : "failed");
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
      box.open = true;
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
      turn.traffic = { title, list, events: 0, errors: 0 };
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

  function finish(note, review) {
    if (!turn) return;
    clearNotice();
    turn.wait?.remove();
    turn.steps.forEach((row) => { if (row.className === "step running") row.className = "step"; });
    if (turn.card) add(turn.card);
    if (note || (!turn.said && !turn.steps.size)) add(make("div", "msg agent", note || "No output."));
    if (review && [...turn.files.values()].includes("edit")) {
      const button = add(make("button", "", "Review changes"));
      button.onclick = () => vscode.postMessage({ type: "review" });
    }
    turn = undefined;
  }

  function send() {
    const text = input.value.trim();
    if (!text || busy || locked) return;
    setBusy(true);
    vscode.postMessage({ type: "send", text, agent: agent.value, mode: mode.value, context: context() });
    input.value = "";
  }
  $("send").onclick = send;
  $("stop").onclick = () => vscode.postMessage({ type: "stop" });
  $("clear").onclick = () => vscode.postMessage({ type: "clear" });
  $("setup").onclick = $("notice-setup").onclick = () => vscode.postMessage({ type: "configure" });
  $("popout").onclick = () => vscode.postMessage({ type: "popout" });
  $("verbose").onclick = () => vscode.postMessage({ type: "verbose", on: $("verbose").getAttribute("aria-pressed") !== "true" });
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
    updateSide();
  }
  agent.onchange = () => { updateAgent(); vscode.postMessage({ type: "agent", agent: agent.value }); };
  chips.forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"))));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  window.addEventListener("message", ({ data }) => {
    if (data.type === "init") showAgents(data.agents, data.agent);
    if (data.type === "agents") showAgents(data.agents, data.selected);
    if (data.type === "sessions") onSessions(data);
    if (data.type === "folderChanged" && pastOpen()) askSessions();
    if (data.type === "history") onHistory(data);
    if (data.type === "side") onSide(data);
    if (data.type === "user") {
      add(make("div", "msg you", data.text));
      turn = { steps: new Map(), files: new Map() };
      turn.wait = add(make("small", "", "Working..."));
      setBusy(true);
    }
    if (data.type === "event") onEvent(data.event);
    if (data.type === "raw" && turn) onRaw(data.entry);
    if (data.type === "verbose" || data.type === "init") $("verbose").setAttribute("aria-pressed", String(!!data.verbose || !!data.on));
    if (data.type === "notice" && turn) {
      turn.notice = add(make("div", "msg notice", data.message));
      log.appendChild(turn.wait);
      scroll();
    }
    if (data.type === "done") { finish(data.note, data.review); setBusy(false); }
    if (data.type === "error") { clearNotice(); turn?.wait?.remove(); turn = undefined; add(make("div", "msg error", data.message)); setBusy(false); }
    if (data.type === "cleared") { log.innerHTML = empty; turn = undefined; locked = false; setBusy(false); }
  });
  vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
