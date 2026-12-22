// Builds the Dev Flow webview. Every value that comes from Jira, GitHub or git is escaped here.
// Colour carries state only together with an icon and a word, and forced-colors mode gets system colours.
import { ProviderSetting, WORDS } from "./provider";
import type { CheckState, FlowViewModel } from "./types";

export const esc = (s: unknown): string =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string
  );

/** Commands the view may ask the extension to run. The host rejects anything else. */
export const FLOW_COMMANDS = [
  "refresh",
  "newTicket",
  "commit",
  "openPr",
  "comment",
  "transition",
  "scan",
  "setTokens",
  "openSettings",
  "providerAuto",
  "providerGitHub",
  "providerGitLab"
] as const;
export type FlowCommand = (typeof FLOW_COMMANDS)[number];

const ICON: Record<CheckState | "none", { icon: string; word: string; cls: string }> = {
  success: { icon: "✓", word: "passed", cls: "ok" },
  failure: { icon: "✕", word: "failed", cls: "bad" },
  pending: { icon: "●", word: "running", cls: "wait" },
  neutral: { icon: "–", word: "skipped", cls: "mute" },
  none: { icon: "–", word: "no checks", cls: "mute" }
};

const state = (s: CheckState | "none") => {
  const i = ICON[s];
  return `<span class="st ${i.cls}"><span aria-hidden="true">${i.icon}</span> ${i.word}</span>`;
};

const link = (url: string, text: string) =>
  /^https:\/\//.test(url) ? `<a href="${esc(url)}">${esc(text)}</a>` : esc(text);

function ticketCard(m: FlowViewModel): string {
  if (!m.key)
    return `<section class="card"><h2>Ticket</h2><p class="mute">The branch name has no Jira key.</p></section>`;
  const t = m.ticket;
  if (!t)
    return `<section class="card"><h2>Ticket</h2><p><b>${esc(m.key)}</b></p><p class="mute">Jira details are not available.</p></section>`;
  const cls = t.statusCategory === "done" ? "ok" : t.statusCategory === "indeterminate" ? "wait" : "mute";
  const icon = t.statusCategory === "done" ? "✓" : t.statusCategory === "indeterminate" ? "●" : "○";
  return `<section class="card"><h2>Ticket</h2>
<p class="title">${link(t.url, t.key)} ${esc(t.summary)}</p>
<p><span class="st ${cls}"><span aria-hidden="true">${icon}</span> ${esc(t.status)}</span> <span class="mute">${t.assignee ? `Assignee: ${esc(t.assignee)}` : "Unassigned"}</span></p></section>`;
}

const MERGE_TEXT: Record<string, string> = {
  clean: "Ready to merge",
  blocked: "Blocked (checks or reviews)",
  behind: "Behind develop",
  dirty: "Merge conflicts",
  unstable: "Checks not passing",
  draft: "Draft",
  unknown: "Merge state unknown",
  has_hooks: "Ready to merge"
};

function prCard(m: FlowViewModel): string {
  const pr = m.pr;
  const words = WORDS[m.provider];
  if (!pr)
    return `<section class="card"><h2>${words.Request}</h2><p class="mute">${m.protectedBranch ? "This is a protected branch." : `No ${words.request} for this branch yet.`}</p></section>`;
  const review =
    pr.review === "approved" ? "Approved" : pr.review === "changes_requested" ? "Changes requested" : "No review yet";
  const rows = pr.checks.map((c) => `<li><span class="name">${esc(c.name)}</span> ${state(c.state)}</li>`).join("");
  return `<section class="card"><h2>${words.Request}</h2>
<p class="title">${link(pr.url, `${words.mark}${pr.number}`)} ${esc(pr.title)}</p>
<p><span class="chip">${esc(pr.state)}</span> <span class="chip">${esc(MERGE_TEXT[pr.mergeable] ?? pr.mergeable)}</span> <span class="chip">${esc(review)}</span></p>
<p>Checks: ${state(pr.checksOverall)}</p>${rows ? `<ul class="checks">${rows}</ul>` : ""}</section>`;
}

function branchCard(m: FlowViewModel): string {
  const ab = m.aheadBehind;
  const run = m.lastRun;
  return `<section class="card"><h2>Branch</h2>
<p class="title">${esc(m.branch || "(no branch)")}</p>
<p>${ab ? `<span class="chip">${ab.ahead} ahead</span> <span class="chip">${ab.behind} behind</span> <span class="mute">origin/develop</span>` : `<span class="mute">Ahead/behind unavailable (no origin/develop).</span>`}</p>
<p>Last ${WORDS[m.provider].ci}: ${run ? `${state(run.conclusion)} <span class="mute">${esc(run.name)}</span>` : `<span class="mute">none found</span>`}</p></section>`;
}

const MAX_BAR = 20;

function chainCard(m: FlowViewModel): string {
  const c = m.chain;
  if (!c)
    return `<section class="card"><h2>Promotion</h2><p class="mute">Needs a ${WORDS[m.provider].name} repository and token.</p></section>`;
  const parts: string[] = [];
  c.branches.forEach((b, i) => {
    parts.push(
      `<li class="node"><span class="dot" aria-hidden="true"></span><span class="bname">${esc(b)}</span></li>`
    );
    const step = c.steps[i];
    if (!step) return;
    const n = step.ahead;
    const text = n === null ? "unknown" : n === 0 ? "in sync" : `${n} commit${n === 1 ? "" : "s"} to promote`;
    const icon = n === null ? "?" : n === 0 ? "✓" : "↑";
    const cls = n === null ? "mute" : n === 0 ? "ok" : "wait";
    const width = n ? Math.min(n, MAX_BAR) : 0;
    const next = c.next === step ? ` <span class="chip">next</span>` : "";
    parts.push(
      `<li class="edge"><span class="rail" aria-hidden="true"><span class="fill w${width}"></span></span><span class="st ${cls}"><span aria-hidden="true">${icon}</span> ${esc(step.from)} to ${esc(step.to)}: ${text}</span>${next}</li>`
    );
  });
  return `<section class="card"><h2>Promotion</h2><ol class="chain" aria-label="Promotion chain">${parts.join("")}</ol></section>`;
}

const buttons = (short: string): [FlowCommand, string][] => [
  ["newTicket", "New ticket + branch"],
  ["commit", "Commit"],
  ["openPr", `Open ${short}`],
  ["comment", `Comment ${short} link on Jira`],
  ["transition", "Transition ticket"],
  ["scan", "Scan staged for secrets"]
];

const CHOICES: [FlowCommand, ProviderSetting, string][] = [
  ["providerAuto", "auto", "Auto"],
  ["providerGitHub", "github", "GitHub"],
  ["providerGitLab", "gitlab", "GitLab"]
];

function providerSwitch(m: FlowViewModel): string {
  const items = CHOICES.map(
    ([cmd, value, text]) =>
      `<button data-cmd="${cmd}" class="ghost" aria-pressed="${m.providerSetting === value}">${text}</button>`
  ).join("");
  const used =
    m.providerSetting === "auto" && m.repo ? ` <span class="mute small">${WORDS[m.provider].name}</span>` : "";
  return `<div class="providers" role="group" aria-label="Provider">${items}${used}</div>`;
}

export function renderFlowBody(m: FlowViewModel): string {
  const notes = [
    ...m.notes.map((n) => `<p class="note">${esc(n)}</p>`),
    ...m.errors.map((e) => `<p class="err"><span aria-hidden="true">✕</span> ${esc(e)}</p>`)
  ].join("");
  return `<header><div class="repo">${m.repo ? esc(`${m.repo.owner}/${m.repo.name}`) : `No ${WORDS[m.provider].name} repository`}</div>
<button data-cmd="refresh" class="ghost" title="Refresh">Refresh</button></header>
${providerSwitch(m)}
${notes}
${ticketCard(m)}${prCard(m)}${branchCard(m)}${chainCard(m)}
<section class="card"><h2>Actions</h2><div class="actions">${buttons(WORDS[m.provider].short)
    .map(([c, t]) => `<button data-cmd="${c}"${c === "commit" ? ' class="main"' : ""}>${esc(t)}</button>`)
    .join("")}</div>
<p class="mute small">Every action shows exactly what it will do and asks first. Nothing here merges or pushes to protected branches.</p></section>
<footer class="mute small">Updated ${esc(m.updatedLabel)} <button data-cmd="setTokens" class="link">Set tokens</button> <button data-cmd="openSettings" class="link">Settings</button></footer>`;
}

const WIDTHS = Array.from({ length: MAX_BAR + 1 }, (_, i) => `.w${i}{width:${(i * 100) / MAX_BAR}%}`).join("");
const CSS =
  WIDTHS +
  `
:root{color-scheme:light dark}
body{margin:0;padding:8px 10px 16px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);background:var(--vscode-sideBar-background,var(--vscode-editor-background))}
header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}
.repo{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card{border:1px solid var(--vscode-widget-border,var(--vscode-panel-border,#8884));border-radius:6px;padding:8px 10px;margin:8px 0;background:var(--vscode-editorWidget-background,transparent)}
h2{margin:0 0 6px;font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--vscode-descriptionForeground)}
p{margin:4px 0;line-height:1.4}.title{font-weight:600;word-break:break-word}
.mute{color:var(--vscode-descriptionForeground)}.small{font-size:11px}
.chip{display:inline-block;padding:0 7px;border-radius:9px;border:1px solid var(--vscode-widget-border,#8886);font-size:11px;margin-right:2px}
.st{font-weight:600;white-space:nowrap}
.ok{color:var(--vscode-testing-iconPassed,#73c991)}.bad{color:var(--vscode-testing-iconFailed,#f14c4c)}.wait{color:var(--vscode-editorWarning-foreground,#cca700)}.st.mute{color:var(--vscode-descriptionForeground)}
.checks{list-style:none;margin:4px 0 0;padding:0}.checks li{display:flex;justify-content:space-between;gap:8px;padding:2px 0;border-top:1px solid var(--vscode-widget-border,#8883)}.name{overflow:hidden;text-overflow:ellipsis}
.chain{list-style:none;margin:0;padding:0}.node{display:flex;align-items:center;gap:8px;font-weight:600}
.dot{width:10px;height:10px;border-radius:50%;border:2px solid var(--vscode-progressBar-background,#0e70c0);flex:none}
.edge{margin:2px 0 2px 4px;padding-left:14px;border-left:2px solid var(--vscode-widget-border,#8886);font-size:12px}
.rail{display:block;height:4px;margin:3px 0;border-radius:0 2px 2px 0;background:var(--vscode-widget-border,#8883);max-width:160px}
.fill{display:block;height:100%;border-radius:0 2px 2px 0;background:var(--vscode-progressBar-background,#0e70c0)}
button{font:inherit;cursor:pointer;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:1px solid var(--vscode-button-border,transparent);border-radius:3px;padding:4px 10px;text-align:left}
button:hover{background:var(--vscode-button-hoverBackground)}
.actions{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:6px}
.actions button{color:var(--vscode-button-secondaryForeground);background:var(--vscode-button-secondaryBackground);text-align:center;font-size:12px;padding:5px 6px}
.actions button:hover{background:var(--vscode-button-secondaryHoverBackground)}
.actions button.main{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
.actions button.main:hover{background:var(--vscode-button-hoverBackground)}
button.ghost{background:transparent;color:var(--vscode-textLink-foreground);border-color:var(--vscode-widget-border,#8886)}
.providers{display:flex;flex-wrap:wrap;align-items:center;gap:4px}.providers button{font-size:11px;padding:2px 8px}
.providers button[aria-pressed=true]{color:var(--vscode-button-foreground);background:var(--vscode-button-background)}
button.link{background:none;border:0;padding:0 4px;color:var(--vscode-textLink-foreground);text-decoration:underline}
a{color:var(--vscode-textLink-foreground)}
:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:1px}
.note{color:var(--vscode-descriptionForeground);border-left:3px solid var(--vscode-editorInfo-foreground,#3794ff);padding-left:8px}
.err{color:var(--vscode-errorForeground)}
footer{margin-top:8px}
@media (forced-colors:active){.card,.chip,button{border:1px solid CanvasText}button{background:ButtonFace;color:ButtonText}.fill{background:Highlight;forced-color-adjust:none}.dot{border-color:Highlight}.edge,.rail{border-color:CanvasText}.rail{background:Canvas;border:1px solid CanvasText}a,button.link{color:LinkText}.providers button[aria-pressed=true]{background:Highlight;color:HighlightText;forced-color-adjust:none}}
@media (prefers-reduced-motion:no-preference){button{transition:background .12s}}
`;

const SCRIPT = `
const vscode = acquireVsCodeApi();
const main = document.getElementById("main");
window.addEventListener("message", (e) => { if (e.data && e.data.type === "body" && typeof e.data.html === "string") main.innerHTML = e.data.html; });
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cmd]");
  if (b) vscode.postMessage({ type: "cmd", cmd: b.getAttribute("data-cmd") });
});
vscode.postMessage({ type: "ready" });
`;

export function buildFlowHtml(opts: { nonce: string; cspSource: string; model?: FlowViewModel }): string {
  const csp = `default-src 'none'; style-src 'nonce-${opts.nonce}'; script-src 'nonce-${opts.nonce}'; img-src ${opts.cspSource} data:;`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${esc(csp)}"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Dev Flow</title><style nonce="${esc(opts.nonce)}">${CSS}</style></head><body><main id="main">${opts.model ? renderFlowBody(opts.model) : '<p class="mute">Loading...</p>'}</main><script nonce="${esc(opts.nonce)}">${SCRIPT}</script></body></html>`;
}
