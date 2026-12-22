// HTML for the chat view. Uses VS Code theme colours, so it follows light, dark and high contrast.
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
  .agent { background:var(--vscode-editorWidget-background); border:1px solid var(--vscode-widget-border, transparent); }
  .error { border:1px solid var(--vscode-errorForeground); color:var(--vscode-errorForeground); }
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
  .activity { margin:0 0 10px; border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); border-radius:10px; padding:8px 10px; }
  .activity summary { cursor:pointer; font-weight:600; }
  .activity ol { list-style:none; margin:8px 0 0; padding:0; }
  .activity li { position:relative; padding:0 0 8px 18px; font-size:.9em; word-break:break-all; }
  .activity li::before { content:""; position:absolute; left:0; top:3px; width:9px; height:9px; border-radius:50%;
    background:var(--vscode-progressBar-background); }
  .activity li::after { content:""; position:absolute; left:4px; top:14px; bottom:0; width:1px;
    background:var(--vscode-widget-border, var(--vscode-panel-border)); }
  .activity li:last-child::after { display:none; }
  .activity li.running::before { animation:pulse 1s infinite alternate; }
  .activity li.ok::before { background:var(--vscode-testing-iconPassed, var(--vscode-panel-border)); }
  .activity li.failed::before { background:var(--vscode-errorForeground); }
  @keyframes pulse { to { opacity:.25; } }
  @media (prefers-reduced-motion: reduce) { .activity li.running::before { animation:none; } }
  .map { display:block; width:100%; max-width:520px; margin-top:4px; }
  .map line { stroke:var(--vscode-widget-border, var(--vscode-panel-border)); }
  .map circle { fill:var(--vscode-progressBar-background); }
  .map .edit circle { fill:var(--vscode-editorWarning-foreground, var(--vscode-panel-border)); }
  .map text { fill:var(--vscode-foreground); font-size:11px; }
  .map g[role="button"] { cursor:pointer; }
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
  <button id="terminal" title="Open the agent's own terminal">Terminal</button>
  <button id="popout" title="Open in a new window">Pop out</button>
  <button id="clear">New</button>
</header>
<div id="notice" role="status" hidden><span id="notice-text"></span><button id="notice-setup">Set up</button></div>
<div id="log" role="log" aria-live="polite">
  <div class="empty"><h2>What should we work on?</h2><p>Pick what to attach below.</p><small><b>Read only</b> changes nothing. <b>Auto edit</b> changes project files. <b>Full access</b> runs anything.</small></div>
</div>
<footer>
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
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const log = $("log"), input = $("input"), agent = $("agent"), mode = $("mode");
  const empty = log.innerHTML;
  const chips = [...document.querySelectorAll(".chip")];
  const SVG = "http://www.w3.org/2000/svg";
  // One "turn" is the current reply: its activity card and its text bubble.
  let turn, busy = false;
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
  function setBusy(value) { busy = value; $("send").disabled = value; $("stop").disabled = !value; }

  function activity() {
    if (turn.card) return;
    const card = make("details", "activity");
    card.open = true;
    turn.title = make("summary");
    turn.list = make("ol");
    turn.map = document.createElementNS(SVG, "svg");
    turn.map.setAttribute("class", "map");
    turn.map.setAttribute("aria-label", "Files the agent touched");
    card.append(turn.title, turn.list, turn.map);
    turn.card = card;
    add(card);
    if (turn.bubble) log.appendChild(turn.bubble);
  }

  // A small map: the agent on the left, one branch for each file it read or edited.
  function drawMap() {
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

  function onEvent(e) {
    if (!turn) return;
    if (e.kind === "text") {
      if (!turn.bubble) turn.bubble = add(make("div", "msg agent", ""));
      turn.wait?.remove();
      turn.bubble.textContent += e.text;
    } else if (e.kind === "step") {
      turn.wait?.remove();
      activity();
      if (!turn.steps.has(e.id)) {
        turn.steps.set(e.id, turn.list.appendChild(make("li", "running", e.label)));
        if (e.file && (e.action === "read" || e.action === "edit")) {
          if (turn.files.get(e.file) !== "edit") turn.files.set(e.file, e.action);
          drawMap();
        }
      }
      turn.title.textContent = turn.steps.size + " steps, " + turn.files.size + " files";
    } else if (e.kind === "stepDone") {
      const li = turn.steps.get(e.id);
      if (li) li.className = e.ok ? "ok" : "failed";
    } else if (e.kind === "error") {
      add(make("div", "msg error", e.message));
    }
    scroll();
  }

  function finish(note, review) {
    if (!turn) return;
    turn.wait?.remove();
    turn.list?.querySelectorAll(".running").forEach((li) => (li.className = ""));
    if (note || (!turn.bubble && !turn.card)) add(make("div", "msg agent", note || "No output."));
    if (review && [...turn.files.values()].includes("edit")) {
      const button = add(make("button", "", "Review changes"));
      button.onclick = () => vscode.postMessage({ type: "review" });
    }
    turn = undefined;
  }

  function send() {
    const text = input.value.trim();
    if (!text || busy) return;
    setBusy(true);
    vscode.postMessage({ type: "send", text, agent: agent.value, mode: mode.value, context: context() });
    input.value = "";
  }
  $("send").onclick = send;
  $("stop").onclick = () => vscode.postMessage({ type: "stop" });
  $("clear").onclick = () => vscode.postMessage({ type: "clear" });
  $("setup").onclick = $("notice-setup").onclick = () => vscode.postMessage({ type: "configure" });
  $("popout").onclick = () => vscode.postMessage({ type: "popout" });
  $("fix").onclick = () => vscode.postMessage({ type: "fix", text: input.value.trim(), agent: agent.value, context: context() });
  $("terminal").onclick = () => {
    vscode.postMessage({ type: "terminal", text: input.value.trim(), agent: agent.value, context: context() });
    input.value = "";
  };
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
    mode.disabled = !!(a && a.custom);
    mode.title = mode.disabled ? "A custom agent runs the command you defined. The mode does not apply." : "";
  }
  agent.onchange = () => { updateAgent(); vscode.postMessage({ type: "agent", agent: agent.value }); };
  chips.forEach((c) => (c.onclick = () => c.setAttribute("aria-pressed", String(c.getAttribute("aria-pressed") !== "true"))));
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
  });
  window.addEventListener("message", ({ data }) => {
    if (data.type === "init") showAgents(data.agents, data.agent);
    if (data.type === "agents") showAgents(data.agents);
    if (data.type === "user") {
      add(make("div", "msg you", data.text));
      turn = { steps: new Map(), files: new Map() };
      turn.wait = add(make("small", "", "Working..."));
      setBusy(true);
    }
    if (data.type === "event") onEvent(data.event);
    if (data.type === "done") { finish(data.note, data.review); setBusy(false); }
    if (data.type === "error") { turn?.wait?.remove(); turn = undefined; add(make("div", "msg error", data.message)); setBusy(false); }
    if (data.type === "cleared") { log.innerHTML = empty; turn = undefined; setBusy(false); }
  });
  vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}
