// The Terminal Issues page: a rail with one section for each open terminal, and the analysis of the chosen error.
// Every value from terminal output is put into the page with textContent, never innerHTML.

const SCRIPT = String.raw`
const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (cls, text, onClick, title) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onClick; if (title) b.title = title; return b; };
let state = { sessions: [], selected: null, detail: null };
const closed = new Set();
const openFrames = new Set();

const plural = (n, word) => n + " " + word + (n === 1 ? "" : "s");

function drawRail() {
  const rail = $("rail");
  rail.textContent = "";
  if (!state.sessions.length) {
    rail.appendChild(el("p", "muted pad", "No terminal is open."));
    return;
  }
  state.sessions.forEach((s) => {
    const box = el("details", "session");
    box.open = !closed.has(s.id);
    box.ontoggle = () => { if (box.open) closed.delete(s.id); else closed.add(s.id); };
    const head = el("summary");
    head.appendChild(el("span", "dot " + (s.errors ? "e" : s.warnings ? "w" : "ok")));
    head.appendChild(el("span", "name", s.name));
    head.appendChild(el("span", "count", s.errors + s.warnings ? s.errors + " / " + s.warnings : "clean"));
    head.appendChild(button("mini", "Clear", (e) => { e.preventDefault(); vscode.postMessage({ type: "clearTerminal", session: s.id }); }, "Clear the issues of this terminal. The terminal stays."));
    box.appendChild(head);
    const runs = s.runs.filter((r) => r.issues.length || r.failed);
    if (!runs.length) box.appendChild(el("p", "muted pad", "No issues in this terminal."));
    runs.forEach((r) => {
      const run = el("div", "run");
      run.appendChild(el("div", "cmd", "$ " + r.command));
      if (r.running) run.appendChild(el("span", "tag", "running"));
      else if (r.exit) run.appendChild(el("span", "tag", "exit " + r.exit));
      r.issues.forEach((i) => {
        const on = state.selected && state.selected.run === r.id && state.selected.line === i.line;
        const b = el("button", "issue" + (on ? " on" : ""));
        b.type = "button";
        if (on) b.setAttribute("aria-current", "true");
        b.appendChild(el("span", "dot " + (i.severity === "error" ? "e" : "w")));
        b.appendChild(el("span", "text", i.line));
        b.title = i.line;
        b.onclick = () => vscode.postMessage({ type: "select", session: s.id, run: r.id, line: i.line });
        run.appendChild(b);
      });
      box.appendChild(run);
    });
    rail.appendChild(box);
  });
}

function field(label, value, onClick) {
  const f = el("div", "field");
  f.appendChild(el("span", "lab", label));
  const v = onClick ? button("link", value, onClick) : el("span", "val", value);
  f.appendChild(v);
  return f;
}

function chain(frames) {
  const box = el("ol", "chain");
  const lastApp = frames.map((f) => f.kind).lastIndexOf("app");
  let i = 0;
  while (i < frames.length) {
    if (frames[i].kind === "library") {
      let j = i;
      while (j < frames.length && frames[j].kind === "library") j++;
      const group = el("li", "node lib");
      const d = el("details");
      const key = JSON.stringify([state.selected, i]);
      d.open = openFrames.has(key);
      d.ontoggle = () => { if (d.open) openFrames.add(key); else openFrames.delete(key); };
      d.appendChild(el("summary", "", plural(j - i, "library frame")));
      frames.slice(i, j).forEach((f) => d.appendChild(el("div", "sub", f.text)));
      group.appendChild(d);
      box.appendChild(group);
      i = j;
      continue;
    }
    const f = frames[i];
    const last = i === frames.length - 1;
    const node = el("li", "node app" + (i === lastApp ? " fail" : ""));
    const row = f.file && f.line ? button("link", (f.fn || "(anonymous)"), () => vscode.postMessage({ type: "open", file: f.file, line: f.line, col: f.col })) : el("span", "fn", f.fn || f.text);
    node.appendChild(row);
    if (f.file) node.appendChild(el("span", "where", f.file.split(/[\\/]/).slice(-2).join("/") + (f.line ? ":" + f.line : "")));
    if (i === lastApp) node.appendChild(el("span", "tag err", last ? "failed here" : "nearest to the error"));
    box.appendChild(node);
    i++;
  }
  return box;
}

function section(title, child) {
  const s = el("section", "block");
  s.appendChild(el("h2", "", title));
  s.appendChild(child);
  return s;
}

function list(items) {
  const ul = el("ul", "plain");
  items.forEach((t) => ul.appendChild(el("li", "", t)));
  return ul;
}

function drawDetail() {
  const box = $("detail");
  box.textContent = "";
  const d = state.detail;
  if (!d) {
    const empty = el("div", "empty");
    empty.appendChild(el("h1", "", state.sessions.some((s) => s.errors + s.warnings) ? "Choose an issue" : "No issues"));
    empty.appendChild(el("p", "muted", state.sessions.some((s) => s.errors + s.warnings)
      ? "Pick an error or warning on the left to see what it means and how to fix it."
      : "Errors and warnings from commands run in your terminals appear here. Terminals need shell integration, which VS Code turns on by default."));
    box.appendChild(empty);
    return;
  }
  const a = d.analysis;
  const head = el("header", "head " + a.severity);
  const top = el("div", "top");
  const tags = el("div", "tags");
  tags.appendChild(el("span", "pill " + a.severity, a.severity === "error" ? "Error" : "Warning"));
  tags.appendChild(el("span", "pill plain", a.category));
  if (a.code) tags.appendChild(el("span", "pill plain mono", a.code));
  top.appendChild(tags);
  const actions = el("div", "actions");
  actions.appendChild(button("primary", "Fix with Dev Chat", () => vscode.postMessage({ type: "fix", session: state.selected.session, run: state.selected.run, line: state.selected.line }), "Open the chat and ask the agent how to fix this error"));
  actions.appendChild(button("", "Copy details", () => vscode.postMessage({ type: "copy" })));
  top.appendChild(actions);
  head.appendChild(top);
  head.appendChild(el("h1", "", a.title));
  head.appendChild(el("p", "muted mono", "$ " + d.command));
  head.appendChild(el("p", "muted small", [d.terminal, d.running ? "still running" : d.exit === undefined ? "" : "exit code " + d.exit].filter(Boolean).join("  \u00b7  ")));
  box.appendChild(head);

  const facts = el("div", "facts");
  facts.appendChild(field("Type", a.category));
  if (a.code) facts.appendChild(field("Code", a.code));
  if (a.location) {
    const loc = a.location;
    facts.appendChild(field("Where", loc.file + ":" + loc.line + (loc.col ? ":" + loc.col : ""), () => vscode.postMessage({ type: "open", file: loc.file, line: loc.line, col: loc.col })));
  }
  facts.appendChild(field("Message", a.message));
  box.appendChild(section("What happened", facts));

  if (a.frames.length) box.appendChild(section("How it got there", chain(a.frames)));

  const bar = el("div", "ticks");
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", "Where in the output the problems are. This one is at " + Math.round(a.position * 100) + " percent.");
  [...a.ticks].forEach((t) => bar.appendChild(el("span", t === "e" ? "t e" : t === "w" ? "t w" : "t")));
  const mark = el("span", "mark");
  mark.style.left = (a.position * 100) + "%";
  bar.appendChild(mark);
  const where = el("div", "where-box");
  where.appendChild(bar);
  where.appendChild(el("p", "muted small", "Each bar is a slice of the command's output. Red slices hold errors, amber ones warnings. The marker is this line. " + (d.others ? plural(d.others, "other issue") + " in this run." : "")));
  box.appendChild(section("Where in the output", where));

  const code = el("pre", "code");
  a.context.forEach((c) => {
    const line = el("div", "ln" + (c.focus ? " focus" : c.severity ? " " + c.severity : ""), c.text || " ");
    code.appendChild(line);
  });
  box.appendChild(section("Output around it", code));

  const cols = el("div", "cols");
  const left = el("div"); left.appendChild(el("h3", "", "Likely causes")); left.appendChild(list(a.causes));
  const right = el("div"); right.appendChild(el("h3", "", "What to try")); right.appendChild(list(a.steps));
  cols.append(left, right);
  box.appendChild(section("Reading it", cols));
  box.appendChild(el("p", "muted small", "These hints come from patterns on this computer. The agent in Dev Chat sees your code and can do more."));
}

window.addEventListener("message", (e) => {
  if (e.data.type !== "state") return;
  state = e.data;
  drawRail();
  drawDetail();
});
$("clear-all").onclick = () => vscode.postMessage({ type: "clearAll" });
vscode.postMessage({ type: "ready" });
`;

const CSS = String.raw`
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground)}
.layout{display:grid;grid-template-columns:minmax(220px,300px) 1fr;height:100vh}
@media (max-width:700px){.layout{grid-template-columns:1fr;height:auto}}
aside{display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884))}
aside header{display:flex;align-items:center;justify-content:space-between;padding:12px 14px}
aside h1{margin:0;font-size:1em;font-weight:600}
#rail{overflow:auto;flex:1;padding:0 8px 12px}
main{overflow:auto;padding:20px 28px 40px;min-width:0}
main>*{max-width:860px}
.muted{color:var(--vscode-descriptionForeground)}.small{font-size:.9em}.pad{padding:4px 10px}.mono{font-family:var(--vscode-editor-font-family,monospace)}
.session{margin:2px 0;border-radius:6px}
.session>summary{display:flex;align-items:center;gap:8px;padding:6px 8px;cursor:pointer;border-radius:6px;list-style:none}
.session>summary::-webkit-details-marker{display:none}
.session>summary:hover{background:var(--vscode-list-hoverBackground)}
.name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.count{color:var(--vscode-descriptionForeground);font-size:.85em}
.dot{flex:none;width:8px;height:8px;border-radius:50%;background:var(--vscode-descriptionForeground)}
.dot.e{background:var(--vscode-errorForeground,#f14c4c)}.dot.w{background:var(--vscode-editorWarning-foreground,#cca700)}.dot.ok{background:var(--vscode-testing-iconPassed,#73c991)}
.run{margin:2px 0 8px 14px;padding-left:8px;border-left:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884))}
.cmd{font-family:var(--vscode-editor-font-family,monospace);font-size:.85em;color:var(--vscode-descriptionForeground);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 4px}
.tag{display:inline-block;margin:0 4px 2px;font-size:.75em;padding:0 6px;border-radius:999px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.tag.err{background:var(--vscode-errorForeground,#f14c4c);color:var(--vscode-editor-background)}
button{font:inherit;cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:4px;padding:4px 12px;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button.primary{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.mini{padding:0 8px;font-size:.8em;background:transparent;color:var(--vscode-descriptionForeground)}
button.mini:hover{background:var(--vscode-toolbar-hoverBackground);color:var(--vscode-foreground)}
button.link{padding:0;border:0;background:none;color:var(--vscode-textLink-foreground);text-align:left;word-break:break-all}
button.link:hover{text-decoration:underline}
.issue{display:flex;align-items:center;gap:8px;width:100%;margin:1px 0;padding:4px 6px;border:0;border-radius:4px;background:transparent;color:var(--vscode-foreground);text-align:left}
.issue:hover{background:var(--vscode-list-hoverBackground)}
.issue.on{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}
.issue .text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.head{padding:16px 18px;border-radius:10px;border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));border-left-width:4px;background:var(--vscode-editorWidget-background,transparent)}
.head.error{border-left-color:var(--vscode-errorForeground,#f14c4c)}.head.warning{border-left-color:var(--vscode-editorWarning-foreground,#cca700)}
.top{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.tags,.actions{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.head h1{margin:10px 0 4px;font-size:1.35em;line-height:1.3;word-break:break-word}
.head p{margin:0;word-break:break-all}
.pill{font-size:.78em;padding:1px 10px;border-radius:999px;border:1px solid var(--vscode-widget-border,#8886)}
.pill.error{color:var(--vscode-errorForeground,#f14c4c);border-color:currentColor}.pill.warning{color:var(--vscode-editorWarning-foreground,#cca700);border-color:currentColor}
.pill.plain{color:var(--vscode-descriptionForeground)}
.block{margin-top:22px}
.block h2{margin:0 0 8px;font-size:.78em;letter-spacing:.08em;text-transform:uppercase;color:var(--vscode-descriptionForeground)}
.block h3{margin:0 0 6px;font-size:1em}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.field{padding:10px 12px;border-radius:8px;border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));min-width:0}
.field:last-child{grid-column:1/-1}
.lab{display:block;font-size:.78em;color:var(--vscode-descriptionForeground);margin-bottom:2px}
.val{word-break:break-word}
.chain{list-style:none;margin:0;padding:0 0 0 6px}
.node{position:relative;padding:0 0 12px 22px;min-width:0}
.node::before{content:"";position:absolute;left:3px;top:6px;width:9px;height:9px;border-radius:50%;background:var(--vscode-progressBar-background,#0078d4)}
.node::after{content:"";position:absolute;left:7px;top:17px;bottom:-2px;width:1px;background:var(--vscode-widget-border,var(--vscode-panel-border,#8886))}
.node:last-child::after{display:none}
.node.lib::before{background:transparent;border:1px solid var(--vscode-descriptionForeground)}
.node.fail::before{background:var(--vscode-errorForeground,#f14c4c);box-shadow:0 0 0 4px color-mix(in srgb,var(--vscode-errorForeground,#f14c4c) 25%,transparent)}
.node .where{margin-left:8px;color:var(--vscode-descriptionForeground);font-size:.9em;word-break:break-all}
.node details summary{cursor:pointer;color:var(--vscode-descriptionForeground)}
.sub{font-family:var(--vscode-editor-font-family,monospace);font-size:.82em;color:var(--vscode-descriptionForeground);padding:2px 0 0 8px;word-break:break-all}
.ticks{position:relative;display:flex;gap:2px;height:22px;align-items:flex-end}
.t{flex:1;height:6px;border-radius:2px;background:var(--vscode-widget-border,var(--vscode-panel-border,#8886))}
.t.e{height:20px;background:var(--vscode-errorForeground,#f14c4c)}.t.w{height:13px;background:var(--vscode-editorWarning-foreground,#cca700)}
.mark{position:absolute;top:-6px;width:0;height:0;margin-left:-5px;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid var(--vscode-foreground)}
.where-box{padding-top:8px}
.code{margin:0;padding:8px 0;border-radius:8px;overflow:auto;border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));background:var(--vscode-textCodeBlock-background,transparent);font-family:var(--vscode-editor-font-family,monospace);font-size:var(--vscode-editor-font-size,.9em)}
.ln{padding:0 12px;white-space:pre-wrap;word-break:break-all;min-height:1.4em;border-left:3px solid transparent}
.ln.error{color:var(--vscode-errorForeground,#f14c4c)}.ln.warning{color:var(--vscode-editorWarning-foreground,#cca700)}
.ln.focus{border-left-color:var(--vscode-errorForeground,#f14c4c);background:var(--vscode-editor-lineHighlightBackground,#8882);font-weight:600}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
.plain{margin:0;padding-left:18px}.plain li{margin:3px 0}
.empty{padding:60px 0;text-align:center}.empty h1{font-size:1.3em;margin:0 0 6px}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:1px}
@media (forced-colors:active){.head,.field,.code,button,.pill{border:1px solid CanvasText}}
`;

export function buildIssuesHtml(nonce: string): string {
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Terminal Issues</title><style nonce="${nonce}">${CSS}</style></head><body><div class="layout">
<aside aria-label="Terminals"><header><h1>Terminals</h1><button type="button" class="mini" id="clear-all" title="Clear the issues of every terminal. The terminals stay.">Clear all</button></header><div id="rail"></div></aside>
<main id="detail" aria-live="polite"></main>
</div><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
}
