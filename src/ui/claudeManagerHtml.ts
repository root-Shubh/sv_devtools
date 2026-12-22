// The Claude folder page. Names, descriptions and file text are put into the page with textContent or .value,
// never innerHTML. Secret values are masked before they are sent here.

const SCRIPT = String.raw`
const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (cls, text, onClick) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onClick; return b; };
const send = (type, extra) => vscode.postMessage(Object.assign({ type }, extra || {}));
const TABS = ["skills", "agents", "commands", "settings"];
const SCOPES = { project: "Project", user: "User" };
let data = { project: false, items: [], settings: [] };
let tab = "skills";
let editing = null; // { id, version }

function card(title, badges, lines, actions, bad) {
  const c = el("article", "card" + (bad ? " warn" : ""));
  const head = el("div", "head");
  head.appendChild(el("h3", "", title));
  const tags = el("span", "tags");
  badges.forEach((b) => tags.appendChild(el("span", "badge", b)));
  head.appendChild(tags);
  c.appendChild(head);
  lines.filter(Boolean).forEach((l) => c.appendChild(typeof l === "string" ? el("p", "line", l) : l));
  const row = el("div", "actions");
  actions.forEach((a) => row.appendChild(a));
  c.appendChild(row);
  return c;
}

function itemCard(i) {
  const actions = [
    button("primary", "Open", () => send("open", { id: i.id })),
    button("", "Edit", () => send("edit", { id: i.id })),
    button("", i.enabled ? "Disable" : "Enable", () => send("toggle", { id: i.id })),
    button("danger", "Delete", () => send("delete", { id: i.id }))
  ];
  const badges = [SCOPES[i.scope]];
  if (!i.enabled) badges.push("Disabled");
  if (i.error) badges.push("Invalid");
  const where = i.rel !== i.name ? (i.kind === "skills" ? "Folder: " : "File: ") + i.rel : "";
  return card(i.kind === "commands" ? "/" + i.name : i.name, badges,
    [i.description, where, i.error && el("p", "line error", i.error)], actions, !!i.error);
}

function settingsCard(s) {
  const lines = [];
  if (s.error) lines.push(el("p", "line error", s.error));
  s.sections.forEach((section) => {
    lines.push(el("h4", "", section.title));
    const ul = el("ul");
    section.lines.forEach((l) => ul.appendChild(el("li", "", l)));
    lines.push(ul);
  });
  if (!s.exists) lines.push(s.readOnly ? "Not found." : "Not created yet.");
  else if (!s.sections.length && !s.error) lines.push(s.readOnly ? "No MCP servers." : "Nothing set.");
  if (s.exists && !s.editable && !s.readOnly && !s.error) lines.push("Holds secret values, so edit it in the editor.");
  const actions = [];
  if (!s.exists) {
    if (!s.readOnly) actions.push(button("primary", "Create", () => send("createSettings", { id: s.id })));
  } else {
    actions.push(button("primary", "Open", () => send("open", { id: s.id })));
    if (s.editable) actions.push(button("", "Edit", () => send("edit", { id: s.id })));
    if (!s.readOnly) actions.push(button("danger", "Delete", () => send("delete", { id: s.id })));
  }
  const badges = [SCOPES[s.scope]];
  if (s.error) badges.push("Invalid");
  return card(s.label, badges, lines, actions, !!s.error);
}

function draw() {
  TABS.forEach((t) => {
    const b = $("tab-" + t);
    b.setAttribute("aria-selected", String(t === tab));
    b.tabIndex = t === tab ? 0 : -1;
  });
  $("panel").setAttribute("aria-labelledby", "tab-" + tab);
  const isSettings = tab === "settings";
  $("new").hidden = isSettings;
  $("new").textContent = "+ New " + tab.slice(0, -1);
  if (isSettings) $("create").hidden = true;
  const invalid = data.items.filter((i) => i.error).length + data.settings.filter((s) => s.error).length;
  $("invalid").textContent = invalid ? invalid + (invalid > 1 ? " files are" : " file is") + " invalid. Each is marked with the reason and left unchanged." : "";
  const words = $("filter").value.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text) => words.every((w) => text.toLowerCase().includes(w));
  const box = $("panel");
  box.textContent = "";
  const cards = isSettings
    ? data.settings.filter((s) => matches(s.label + " " + s.scope + " " + s.sections.map((x) => x.title + " " + x.lines.join(" ")).join(" "))).map(settingsCard)
    : data.items.filter((i) => i.kind === tab && matches(i.name + " " + i.description + " " + i.scope)).map(itemCard);
  if (!cards.length) box.appendChild(el("p", "empty", words.length ? "Nothing matches." : "No " + tab + " yet."));
  cards.forEach((c) => box.appendChild(c));
}

function show(name) { tab = name; $("create").hidden = true; draw(); }
function closeEditor() { editing = null; $("editor").hidden = true; }

TABS.forEach((t, i) => {
  $("tab-" + t).onclick = () => show(t);
  $("tab-" + t).onkeydown = (e) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    const next = TABS[(i + step + TABS.length) % TABS.length];
    show(next);
    $("tab-" + next).focus();
  };
});
$("filter").oninput = draw;
$("refresh").onclick = () => send("refresh");
$("new").onclick = () => {
  $("create").hidden = false;
  $("create-title").textContent = "New " + tab.slice(0, -1);
  $("name").value = "";
  $("description").value = "";
  $("scope").value = data.project ? "project" : "user";
  $("scope").options[0].disabled = !data.project;
  $("status").textContent = "";
  $("name").focus();
};
$("cancel-create").onclick = () => ($("create").hidden = true);
$("create").onsubmit = (e) => {
  e.preventDefault();
  $("status").textContent = "";
  send("create", { kind: tab, scope: $("scope").value, name: $("name").value.trim(), description: $("description").value.trim() });
};
$("cancel-edit").onclick = closeEditor;
$("editor").onsubmit = (e) => {
  e.preventDefault();
  $("status").textContent = "";
  send("save", { id: editing.id, version: editing.version, text: $("text").value });
};

window.addEventListener("message", (e) => {
  const m = e.data;
  if (m.type === "state") { data = m.data; draw(); }
  else if (m.type === "content") {
    editing = { id: m.id, version: m.version };
    $("create").hidden = true;
    $("editor").hidden = false;
    $("editor-title").textContent = "Edit " + m.title;
    $("text").value = m.text;
    $("status").textContent = "";
    $("editor").scrollIntoView({ block: "nearest" });
    $("text").focus();
  } else if (m.type === "done") { closeEditor(); $("create").hidden = true; $("status").textContent = m.message; }
  else if (m.type === "error") $("status").textContent = m.message;
});
send("ready");
`;

const CSS = String.raw`
*{box-sizing:border-box}
body{margin:0;padding:20px 28px 40px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground)}
main{max-width:920px;margin:0 auto}
header,.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font-size:1.6em;margin:0}h2{font-size:1.1em;margin:0 0 12px}
h3{margin:0;font-size:1.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
h4{margin:6px 0 0;font-size:.85em;text-transform:uppercase;letter-spacing:.06em;color:var(--vscode-descriptionForeground)}
ul{margin:0;padding-left:16px}li{overflow-wrap:anywhere;font-family:var(--vscode-editor-font-family);font-size:.92em}
.sub,.empty{color:var(--vscode-descriptionForeground)}.sub{margin:4px 0 0}
.bar{margin:16px 0 12px}
[role="tablist"]{display:flex;gap:6px;flex-wrap:wrap}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
.card,form{border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));border-radius:8px;background:var(--vscode-editorWidget-background,transparent)}
.card{display:flex;flex-direction:column;gap:4px;padding:12px 14px;min-width:0}
.card.warn{border-color:var(--vscode-editorWarning-foreground,#cca700)}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.tags{display:flex;gap:4px;flex:none}
.badge{font-size:.8em;padding:1px 8px;border-radius:999px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.line{margin:0;color:var(--vscode-descriptionForeground);overflow-wrap:anywhere}
.error{color:var(--vscode-errorForeground)}
.actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:8px}
button{font:inherit;cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:4px;padding:4px 12px;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button.primary,button[aria-selected="true"]{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.danger{background:transparent;color:var(--vscode-errorForeground)}
form{margin-bottom:16px;padding:16px 18px}
.field{display:flex;flex-direction:column;gap:3px;margin-bottom:12px}
input,select,textarea{font:inherit;padding:6px 8px;border-radius:4px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,var(--vscode-widget-border,#8886))}
textarea{width:100%;min-height:320px;resize:vertical;font-family:var(--vscode-editor-font-family)}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:1px}
@media (forced-colors:active){.card,form,button,.badge{border:1px solid CanvasText}}
`;

export function buildClaudeManagerHtml(nonce: string): string {
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  const tab = (id: string, label: string) =>
    `<button type="button" role="tab" id="tab-${id}" aria-controls="panel" aria-selected="false">${label}</button>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Claude Folder</title><style nonce="${nonce}">${CSS}</style></head><body><main>
<header><div><h1>Claude Folder</h1><p class="sub">Skills, agents, commands and settings from this project's .claude folder and your own.</p></div><button type="button" id="refresh">Refresh</button></header>
<div class="bar"><div role="tablist" aria-label="What to show">${tab("skills", "Skills")}${tab("agents", "Agents")}${tab("commands", "Commands")}${tab("settings", "Settings")}</div><input id="filter" type="search" aria-label="Filter" placeholder="Filter"><button type="button" class="primary" id="new">+ New</button></div>
<p id="status" role="status" class="sub"></p><p id="invalid" class="error"></p>
<form id="create" hidden aria-labelledby="create-title"><h2 id="create-title"></h2>
<label class="field">Name<input id="name" maxlength="64" placeholder="release-notes" autocomplete="off" spellcheck="false" required></label>
<label class="field">Description (when should Claude use it?)<input id="description" maxlength="1024" autocomplete="off" required></label>
<label class="field">Where<select id="scope"><option value="project">This project</option><option value="user">All my projects</option></select></label>
<div class="actions"><button type="submit" class="primary">Create</button><button type="button" id="cancel-create">Cancel</button></div></form>
<form id="editor" hidden aria-labelledby="editor-title"><h2 id="editor-title"></h2><textarea id="text" spellcheck="false" aria-label="File content"></textarea>
<div class="actions"><button type="submit" class="primary">Save</button><button type="button" id="cancel-edit">Cancel</button></div></form>
<div class="grid" id="panel" role="tabpanel"></div>
</main><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
}
