// The Connections page: saved connections as cards and one form to add or edit them. Every value is put
// into the page with textContent or .value, never innerHTML. No passwords or tokens are ever sent here.

const SCRIPT = String.raw`
const vscode = acquireVsCodeApi();
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const button = (cls, text, onClick) => { const b = el("button", cls, text); b.type = "button"; b.onclick = onClick; return b; };
const KINDS = { postgres: "PostgreSQL", mysql: "MySQL", sqlite: "SQLite" };
const SERVICE_NAMES = { github: "GitHub", gitlab: "GitLab", jira: "Jira" };
let data = { ssh: [], db: [], services: [], tools: [] };
let editing = null; // { type, original, hasSecret }

const F = (key, label, extra) => Object.assign({ key, label }, extra || {});
function fieldsFor(type, values) {
  if (type === "ssh") return [F("name", "Name", { placeholder: "Production web" }), F("host", "Host", { placeholder: "example.com or an alias from ~/.ssh/config" }),
    F("user", "User", { optional: true }), F("port", "Port", { optional: true, placeholder: "22" }), F("identityFile", "Key file", { optional: true, placeholder: "~/.ssh/id_ed25519" })];
  if (type === "db") {
    const sqlite = values.kind === "sqlite";
    const list = [F("kind", "Type", { choices: Object.entries(KINDS) }), F("name", "Name", { placeholder: "Reporting" }),
      F("database", sqlite ? "Database file" : "Database name")];
    if (!sqlite) list.push(F("host", "Host", { optional: true, placeholder: "localhost" }), F("port", "Port", { optional: true, placeholder: values.kind === "mysql" ? "3306" : "5432" }),
      F("user", "User", { optional: true, help: "A read-only account is safest." }),
      F("password", "Password", { optional: true, secret: true, help: editing && editing.hasSecret ? "Saved. Leave empty to keep it." : "Kept in VS Code secret storage." }));
    return list;
  }
  const saved = data.services.some((s) => s.service === values.service && s.hasToken);
  const list = [F("service", "Service", { choices: Object.entries(SERVICE_NAMES) })];
  if (values.service !== "github") list.push(F("url", "Server address", { optional: values.service === "gitlab", placeholder: values.service === "jira" ? "https://your-site.atlassian.net" : "https://gitlab.com" }));
  if (values.service === "jira") list.push(F("email", "Account email"));
  list.push(F("token", "Token", { secret: true, help: saved ? "Saved. Leave empty to keep it." : "Kept in VS Code secret storage. A read-only token is safest." }));
  return list;
}

const formValues = () => Object.fromEntries([...$("form").querySelectorAll("[data-key]")].map((n) => [n.dataset.key, n.value]));

// Says up front when the program a connection needs is not installed.
function warnMissing(values) {
  const id = editing.type === "ssh" ? "ssh" : editing.type === "db" ? ({ postgres: "psql", mysql: "mysql", sqlite: "sqlite3" })[values.kind || "postgres"] : "";
  const tool = data.tools.find((t) => t.id === id);
  const box = $("form-warning");
  box.hidden = !tool || tool.found;
  box.textContent = tool && !tool.found ? tool.label + " was not found on this computer, so Connect will not work until it is installed or located. " + tool.hint : "";
}

function drawFields(values) {
  const box = $("fields");
  box.textContent = "";
  fieldsFor(editing.type, values).forEach((f) => {
    const row = el("label", "field");
    row.appendChild(el("span", "lab", f.label + (f.optional ? " (optional)" : "")));
    let input;
    if (f.choices) {
      input = el("select");
      f.choices.forEach(([value, text]) => { const o = el("option", "", text); o.value = value; input.appendChild(o); });
      input.value = values[f.key] || f.choices[0][0];
      input.onchange = () => {
        const now = formValues();
        if (f.key === "service") {
          const s = data.services.find((x) => x.service === now.service) || {};
          Object.assign(now, { url: s.url || "", email: s.email || "", token: "" });
        }
        drawFields(now);
        $("fields").querySelector('[data-key="' + f.key + '"]').focus();
      };
    } else {
      input = el("input");
      input.type = f.secret ? "password" : "text";
      input.value = values[f.key] || "";
      input.placeholder = f.placeholder || "";
      input.spellcheck = false;
      input.autocomplete = "off";
    }
    input.dataset.key = f.key;
    row.appendChild(input);
    if (f.help) row.appendChild(el("span", "help", f.help));
    const error = el("span", "error");
    error.dataset.error = f.key;
    row.appendChild(error);
    box.appendChild(row);
  });
  warnMissing(values);
}

function openForm(type, values, original, hasSecret) {
  editing = { type, original, hasSecret };
  $("status").textContent = "";
  $("form").hidden = false;
  $("form-title").textContent = original ? "Edit " + original : "Add a connection";
  $("types").hidden = !!original;
  ["ssh", "db", "service"].forEach((t) => $("type-" + t).setAttribute("aria-pressed", String(t === type)));
  const full = Object.assign(type === "db" ? { kind: "postgres" } : type === "service" ? { service: "github" } : {}, values);
  if (type === "service") {
    const s = data.services.find((x) => x.service === full.service) || {};
    if (full.url === undefined) full.url = s.url || "";
    if (full.email === undefined) full.email = s.email || "";
  }
  drawFields(full);
  $("form").scrollIntoView({ block: "nearest" });
  const first = $("fields").querySelector("input, select");
  if (first) first.focus();
}
function closeForm() { editing = null; $("form").hidden = true; }

function card(title, badge, lines, actions) {
  const c = el("article", "card");
  const head = el("div", "head");
  head.appendChild(el("h3", "", title));
  head.appendChild(el("span", "badge", badge));
  c.appendChild(head);
  lines.filter(Boolean).forEach((l) => c.appendChild(el("p", "line", l)));
  const row = el("div", "actions");
  actions.forEach((a) => row.appendChild(a));
  c.appendChild(row);
  return c;
}
function section(id, cards, empty) {
  const box = $(id);
  box.textContent = "";
  if (!cards.length) box.appendChild(el("p", "empty", empty));
  cards.forEach((c) => box.appendChild(c));
}
const act = (kind, type, name) => () => vscode.postMessage({ type, kind, name });

function drawTools() {
  const missing = data.tools.filter((t) => t.needed && !t.found);
  const used = data.tools.filter((t) => t.needed);
  $("req-summary").textContent = missing.length
    ? "Your saved connections need " + missing.map((t) => t.label).join(", ") + ". Install " + (missing.length > 1 ? "them" : "it") + " or point Dev Tool to " + (missing.length > 1 ? "them" : "it") + "."
    : used.length ? "Everything your saved connections need is installed." : "Dev Tool uses these programs from this computer. Nothing is needed until you save a connection.";
  $("requirements").classList.toggle("alert", missing.length > 0);
  const box = $("list-tools");
  box.textContent = "";
  data.tools.forEach((t) => {
    const c = el("article", "card" + (t.needed && !t.found ? " warn" : ""));
    const head = el("div", "head");
    head.appendChild(el("h3", "", t.label));
    head.appendChild(el("span", "badge", t.found ? "Found" : t.needed ? "Missing" : "Not found"));
    c.appendChild(head);
    c.appendChild(el("p", t.found ? "line" : "line hint", t.found ? t.path : t.hint));
    if (!t.found || t.note) c.appendChild(el("p", "line hint", t.note || t.use));
    const row = el("div", "actions");
    row.appendChild(button(t.found ? "" : "primary", t.found ? "Change..." : "Locate...", () => vscode.postMessage({ type: "locate", tool: t.id })));
    c.appendChild(row);
    box.appendChild(c);
  });
  if (editing) warnMissing(formValues());
}

function draw() {
  drawTools();
  section("list-ssh", data.ssh.map((c) => card(c.name, "SSH", [(c.user ? c.user + "@" : "") + c.host + (c.port ? ":" + c.port : ""), c.identityFile && "Key: " + c.identityFile], [
    button("primary", "Connect", act("ssh", "open", c.name)),
    button("", "Edit", () => openForm("ssh", Object.assign({}, c, { port: c.port ? String(c.port) : "" }), c.name)),
    button("danger", "Delete", act("ssh", "remove", c.name))])), "No servers saved yet.");
  section("list-db", data.db.map((c) => card(c.name, KINDS[c.kind] || c.kind, [c.kind === "sqlite" ? c.database : c.database + " on " + (c.host || "localhost") + (c.port ? ":" + c.port : ""), c.user && "User: " + c.user, c.hasSecret && "Password saved"], [
    button("primary", "Open", act("db", "open", c.name)),
    button("", "Edit", () => openForm("db", Object.assign({}, c, { port: c.port ? String(c.port) : "", password: "" }), c.name, c.hasSecret)),
    button("danger", "Delete", act("db", "remove", c.name))])), "No databases saved yet.");
  section("list-service", data.services.map((s) => {
    const actions = [button(s.hasToken ? "" : "primary", s.hasToken ? "Edit" : "Set up", () => openForm("service", { service: s.service }))];
    if (s.hasToken) actions.push(button("danger", "Remove token", act("service", "remove", s.service)));
    return card(SERVICE_NAMES[s.service], s.hasToken ? "Token saved" : "Not set", [s.url, s.email], actions);
  }), "");
}

window.addEventListener("message", (e) => {
  const m = e.data;
  if (m.type === "state") { data = m.data; draw(); }
  else if (m.type === "form") openForm(m.kind, {});
  else if (m.type === "saved") { closeForm(); $("status").textContent = m.message; }
  else if (m.type === "invalid") {
    document.querySelectorAll("[data-error]").forEach((n) => (n.textContent = m.errors[n.dataset.error] || ""));
    const bad = $("fields").querySelector('[data-key="' + Object.keys(m.errors)[0] + '"]');
    if (bad) bad.focus();
  }
});
$("add").onclick = () => openForm("ssh", {});
$("recheck").onclick = () => vscode.postMessage({ type: "recheck" });
$("req-settings").onclick = () => vscode.postMessage({ type: "settings" });
$("req-help").onclick = () => vscode.postMessage({ type: "help" });
["ssh", "db", "service"].forEach((t) => ($("type-" + t).onclick = () => openForm(t, {})));
$("cancel").onclick = closeForm;
$("form").onsubmit = (e) => {
  e.preventDefault();
  $("status").textContent = "";
  vscode.postMessage({ type: "save", kind: editing.type, original: editing.original, values: formValues() });
};
$("form").onkeydown = (e) => { if (e.key === "Escape") closeForm(); };
vscode.postMessage({ type: "ready" });
`;

const CSS = String.raw`
*{box-sizing:border-box}
body{margin:0;padding:20px 28px 40px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground)}
main{max-width:920px;margin:0 auto}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
h1{font-size:1.6em;margin:0}h2{font-size:.8em;letter-spacing:.08em;text-transform:uppercase;color:var(--vscode-descriptionForeground);margin:24px 0 8px}
h3{margin:0;font-size:1.05em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sub,.help,.empty{color:var(--vscode-descriptionForeground)}.sub{margin:4px 0 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.card,form{border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));border-radius:8px;background:var(--vscode-editorWidget-background,transparent)}
.card{display:flex;flex-direction:column;gap:4px;padding:12px 14px;min-width:0}
.line.hint{word-break:normal;overflow-wrap:anywhere}
.card.warn{border-color:var(--vscode-editorWarning-foreground,#cca700)}
#requirements.alert{border-left:3px solid var(--vscode-editorWarning-foreground,#cca700);padding-left:12px}
.req-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.req-head .actions{margin:0;padding:0}
.warning{margin:0 0 12px;padding:8px 10px;border-radius:4px;border:1px solid var(--vscode-editorWarning-foreground,#cca700)}
.head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.badge{flex:none;font-size:.8em;padding:1px 8px;border-radius:999px;background:var(--vscode-badge-background);color:var(--vscode-badge-foreground)}
.line{margin:0;color:var(--vscode-descriptionForeground);word-break:break-all}
.actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto;padding-top:8px}
button{font:inherit;cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:4px;padding:4px 12px;color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground)}
button.primary{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.danger{background:transparent;color:var(--vscode-errorForeground)}
button[aria-pressed="true"]{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
form{margin-top:16px;padding:16px 18px;max-width:560px}
form h2{margin-top:0}
#types{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}
.field{display:flex;flex-direction:column;gap:3px;margin-bottom:12px}
.field input,.field select{font:inherit;padding:6px 8px;border-radius:4px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid var(--vscode-input-border,var(--vscode-widget-border,#8886))}
.help{font-size:.9em}.error{color:var(--vscode-errorForeground);font-size:.9em}.error:empty{display:none}
[hidden]{display:none!important}
:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:1px}
@media (forced-colors:active){.card,form,button,.badge{border:1px solid CanvasText}}
`;

export function buildConnectionsHtml(nonce: string): string {
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  const type = (id: string, label: string) =>
    `<button type="button" id="type-${id}" aria-pressed="false">${label}</button>`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connections</title><style nonce="${nonce}">${CSS}</style></head><body><main>
<header><div><h1>Connections</h1><p class="sub">Servers, databases and services your agents can use. Stored on this computer.</p></div><button type="button" class="primary" id="add">+ Add connection</button></header>
<p id="status" role="status" class="sub"></p>
<section id="requirements" aria-labelledby="req-title"><div class="req-head"><h2 id="req-title">Requirements</h2><span class="actions"><button type="button" id="recheck">Check again</button><button type="button" id="req-settings">Settings</button><button type="button" id="req-help">How to install</button></span></div><p id="req-summary" class="sub"></p><div class="grid" id="list-tools"></div></section>
<form id="form" hidden novalidate aria-labelledby="form-title"><h2 id="form-title"></h2><p class="warning" id="form-warning" role="alert" hidden></p>
<div id="types" role="group" aria-label="What to add">${type("ssh", "SSH server")}${type("db", "Database")}${type("service", "GitHub, GitLab or Jira")}</div>
<div id="fields"></div>
<div class="actions"><button type="submit" class="primary">Save</button><button type="button" id="cancel">Cancel</button></div></form>
<h2>SSH servers</h2><div class="grid" id="list-ssh"></div>
<h2>Databases</h2><div class="grid" id="list-db"></div>
<h2>Services</h2><div class="grid" id="list-service"></div>
</main><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
}
