// HTML for the API Client webview. Pure string building, so it can be tested without VS Code.
// CSP: no network from the page at all (default-src 'none'); scripts and styles only by nonce; images only as data: URIs.

import { buildPanelScript, PanelData } from "./panelClient";
import { TOOLBOX_CSS } from "../workbench/styles";

export interface HttpPanelOptions {
  nonce: string;
  cspSource: string;
  data: PanelData;
}

export const HTTP_CSS = String.raw`
  .app.http { grid-template-columns: 252px minmax(0, 1fr); }
  .railtabs { display: flex; gap: 4px; padding: 0 12px 8px; }
  .railtabs .tab { flex: 1; }
  .tab { padding: 5px 10px; border-bottom: 2px solid transparent; color: var(--tb-muted); }
  .tab[aria-selected="true"] { color: var(--tb-accent-text); border-bottom-color: var(--tb-accent); }
  .tab .count { margin-left: 6px; padding: 0 6px; border-radius: 999px; background: var(--tb-accent-soft); font-size: 0.85em; }
  .envbox { display: flex; gap: 6px; padding: 0 12px 10px; }
  .envbox .sel { flex: 1; min-width: 0; }
  .sel, .txt { padding: 5px 8px; border: 1px solid var(--tb-hair-strong); border-radius: var(--tb-radius-sm);
    background: var(--vscode-input-background, var(--tb-bg)); color: var(--vscode-input-foreground, var(--tb-fg)); min-width: 0; }
  .txt { width: 100%; font-family: var(--tb-mono); }
  .txt:focus-visible, .sel:focus-visible { border-color: var(--tb-accent); outline: none; box-shadow: 0 0 0 3px color-mix(in srgb, var(--tb-accent) 22%, transparent); }
  .rail-list { overflow: auto; flex: 1; min-height: 0; padding: 0 8px 16px; }
  .railbar { display: flex; flex-wrap: wrap; gap: 6px; padding: 4px 4px 10px; }
  .crow { display: flex; align-items: center; padding-left: calc(var(--d, 0) * 14px); }
  .crow .item { flex: 1; min-width: 0; }
  .btn.sm { padding: 2px 5px; opacity: 0.7; }
  .item.folder svg { transition: transform 120ms var(--tb-ease); }
  .item.folder[aria-expanded="true"] svg { transform: rotate(90deg); }
  .mtag { flex: none; min-width: 3.4em; font-family: var(--tb-mono); font-size: 0.78em; font-weight: 700; letter-spacing: 0.04em; color: var(--tb-accent-text); }
  .item.hist { align-items: flex-start; }
  .hname { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .hname .u { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hname .hmeta { color: var(--tb-muted); font-size: 0.82em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .note { margin: 6px 4px; color: var(--tb-muted); font-size: 0.92em; }

  .main { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .urlbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 14px 20px 4px; }
  .urlbar.second { padding-top: 0; }
  .envbody { margin-top: 10px; }
  .urlbar .sel { font-weight: 600; }
  .urlbar #url { flex: 1; min-width: 200px; padding: 7px 10px; }
  .urlbar #name { width: 180px; }
  .spin { width: 12px; height: 12px; border: 2px solid var(--tb-hair-strong); border-top-color: var(--tb-accent); border-radius: 50%; animation: spin 700ms linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .resolved { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 2px 20px; min-height: 22px; color: var(--tb-muted); font-size: 0.9em; }
  .resolved .ru { color: var(--tb-fg); word-break: break-all; }
  .resolved.err, .resolved.warn { color: var(--tb-warn); }
  .resolved.err { color: var(--tb-err); }
  .resolved:empty { display: none; }
  .tagline { text-transform: uppercase; letter-spacing: 0.08em; font-size: 0.8em; }
  .banner { display: flex; align-items: center; gap: 8px; margin: 4px 20px; padding: 6px 10px; border: 1px solid color-mix(in srgb, var(--tb-warn) 60%, transparent);
    border-radius: var(--tb-radius-sm); color: var(--tb-warn); background: color-mix(in srgb, var(--tb-warn) 10%, transparent); }
  .banner[hidden] { display: none; }
  .split { flex: 1; min-height: 0; display: grid; grid-template-rows: minmax(160px, 0.9fr) minmax(0, 1.1fr); gap: 12px; padding: 8px 20px 12px; }
  .box { display: flex; flex-direction: column; min-height: 0; border: 1px solid var(--tb-hair); border-radius: var(--tb-radius); background: var(--tb-surface); overflow: hidden; }
  .tabbar { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; padding: 0 8px; border-bottom: 1px solid var(--tb-hair); }
  .tabbar .grow { flex: 1; }
  .tabbar .tools { display: flex; align-items: center; gap: 6px; padding: 4px 0; flex-wrap: wrap; }
  .panelbody { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px; }
  .resbody { flex: 1; min-height: 0; overflow: auto; }
  .reshead { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 12px; border-bottom: 1px solid var(--tb-hair); min-height: 40px; }
  .stat { color: var(--tb-muted); font-family: var(--tb-mono); font-variant-numeric: tabular-nums; }
  .kvrow { display: grid; grid-template-columns: auto minmax(100px, 1fr) minmax(120px, 2fr) auto auto; gap: 6px; align-items: center; margin-bottom: 6px; }
  .kvrow.env { grid-template-columns: minmax(100px, 1fr) minmax(120px, 2fr) auto auto; }
  .fld { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; max-width: 520px; }
  .fld .lbl { color: var(--tb-muted); font-size: 0.85em; }
  .fld .hint { color: var(--tb-muted); font-size: 0.85em; }
  .chk { display: flex; align-items: center; gap: 8px; margin: 6px 0; }
  .bodyta { width: 100%; min-height: 150px; height: calc(100% - 40px); font-family: var(--tb-mono); }
  .btn { white-space: nowrap; }
  .rowline { display: flex; align-items: center; gap: 10px; margin-top: 6px; }
  .jsonstate { display: inline-flex; align-items: center; gap: 6px; color: var(--tb-muted); }
  .jsonstate.okc { color: var(--tb-ok); }
  .jsonstate.err { color: var(--tb-err); }
  .tbl { width: 100%; border-collapse: collapse; font-size: 0.95em; }
  .tbl th { text-align: left; padding: 5px 12px; color: var(--tb-muted); font-weight: 600; white-space: nowrap; vertical-align: top; }
  .tbl td { padding: 5px 12px; word-break: break-all; border-top: 1px solid var(--tb-hair); }
  .tbl tr + tr th { border-top: 1px solid var(--tb-hair); }
  .tbl.tim th { width: 220px; }
  .kvinfo { padding: 8px 12px; color: var(--tb-muted); font-family: var(--tb-mono); word-break: break-all; }
  .tbar { display: flex; gap: 2px; height: 14px; margin: 14px 12px 6px; }
  .tseg { border-radius: 3px; min-width: 3px; background: var(--tb-accent); }
  .tseg.s0, .sw.s0 { opacity: 0.35; }
  .tseg.s1, .sw.s1 { opacity: 0.5; }
  .tseg.s2, .sw.s2 { opacity: 0.65; }
  .tseg.s3, .sw.s3 { opacity: 0.8; }
  .tseg.s4, .sw.s4 { opacity: 1; }
  .sw { display: inline-block; width: 10px; height: 10px; margin-right: 8px; border-radius: 2px; background: var(--tb-accent); }
  .imgwrap { padding: 14px; text-align: center; }
  .imgwrap img { max-width: 100%; height: auto; }
  .errmsg { padding: 10px 12px; word-break: break-word; }
  .dialog { position: fixed; inset: 0; display: flex; justify-content: center; align-items: flex-start; padding-top: 8vh;
    background: color-mix(in srgb, var(--tb-bg) 55%, transparent); z-index: 10; }
  .dialog[hidden] { display: none; }
  .sheet { width: min(680px, calc(100vw - 32px)); max-height: 80vh; display: flex; flex-direction: column; border: 1px solid var(--tb-hair-strong);
    border-radius: 12px; background: var(--vscode-quickInput-background, var(--tb-bg)); overflow: hidden; }
  .sheet h2 { margin: 0; padding: 12px 16px; font-size: 1.05em; border-bottom: 1px solid var(--tb-hair); }
  .sheet .content { padding: 12px 16px; overflow: auto; }
  .sheet .actions { display: flex; justify-content: flex-end; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--tb-hair); }
  .sheet textarea { width: 100%; height: 160px; }
  .foot .msg.err { color: var(--tb-err); }
  @media (max-width: 860px) {
    .app.http { grid-template-columns: 1fr; }
    .app.http .rail { display: none; }
    .kvrow { grid-template-columns: auto 1fr 1fr auto; }
  }
  @media (forced-colors: active) {
    .tseg, .sw { forced-color-adjust: none; background: Highlight; }
    .tab[aria-selected="true"] { outline: 2px solid Highlight; outline-offset: -2px; }
    .banner, .chip { border: 1px solid CanvasText; }
  }
`;

export function buildHttpPanelHtml(o: HttpPanelOptions): string {
  const script = buildPanelScript(o.data);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${o.cspSource} 'nonce-${o.nonce}'; script-src 'nonce-${o.nonce}'; img-src data:;">
<title>API Client</title>
<style nonce="${o.nonce}">${TOOLBOX_CSS}${HTTP_CSS}</style>
</head>
<body>
<div class="app http">
  <nav class="rail" aria-label="Saved requests">
    <div class="brand"><span class="dot" aria-hidden="true"></span>API Client</div>
    <div class="envbox">
      <select id="env" class="sel" aria-label="Environment"></select>
      <button id="env-manage" class="btn" type="button">Edit</button>
    </div>
    <div class="railtabs" role="tablist">
      <button id="rail-collections" class="tab" type="button" role="tab" aria-selected="true">Collections</button>
      <button id="rail-history" class="tab" type="button" role="tab" aria-selected="false">History</button>
    </div>
    <div id="rail-list" class="rail-list"></div>
  </nav>
  <div class="col main">
    <div class="urlbar">
      <select id="method" class="sel" aria-label="Method"></select>
      <input id="url" class="txt" type="text" spellcheck="false" placeholder="https://api.example.com/{{path}}" aria-label="URL">
      <button id="send" class="btn primary" type="button">Send</button>
      <button id="cancel" class="btn" type="button" hidden>Cancel</button>
      <span id="spin" class="spin" hidden aria-hidden="true"></span>
    </div>
    <div class="urlbar second">
      <input id="name" class="txt" type="text" placeholder="Request name" aria-label="Request name">
      <button id="save" class="btn" type="button">Save</button>
      <button id="curl-import" class="btn" type="button">Import cURL</button>
      <select id="copy-as" class="sel" aria-label="Copy as"></select>
      <button id="copy-go" class="btn" type="button">Copy code</button>
    </div>
    <div id="resolved" class="resolved" aria-live="polite"></div>
    <div id="banner" class="banner" role="alert" hidden></div>
    <div class="split">
      <section class="box" aria-label="Request">
        <div class="tabbar" id="req-tabs" role="tablist"></div>
        <div class="panelbody" id="req-panel"></div>
      </section>
      <section class="box" aria-label="Response">
        <div class="reshead" id="res-chips"></div>
        <div class="tabbar"><span id="res-tabs" class="tabbar" role="tablist"></span><span class="grow"></span><span id="res-actions" class="tools"></span></div>
        <div class="resbody" id="res" tabindex="0"></div>
      </section>
    </div>
    <footer class="foot" role="status">
      <span id="msg" class="msg"></span>
      <span class="stat">Ctrl+Enter to send</span>
    </footer>
  </div>
</div>
<div id="env-dialog" class="dialog" hidden>
  <div class="sheet" role="dialog" aria-modal="true" aria-label="Environments">
    <h2>Environments and variables</h2>
    <div class="content">
      <div id="env-tabs" class="tabbar"></div>
      <div class="rowline"><input id="env-name" class="txt" type="text" placeholder="Environment name" aria-label="Environment name"><button id="env-remove" class="btn" type="button">Delete environment</button></div>
      <div id="env-body" class="envbody"></div>
      <p class="note">Secret values are kept in VS Code secret storage on this computer. They are never written to the collection file or to history.</p>
    </div>
    <div class="actions"><button id="env-cancel" class="btn" type="button">Cancel</button><button id="env-save" class="btn primary" type="button">Save</button></div>
  </div>
</div>
<div id="curl-dialog" class="dialog" hidden>
  <div class="sheet" role="dialog" aria-modal="true" aria-label="Import cURL">
    <h2>Import a cURL command</h2>
    <div class="content"><textarea id="curl-text" spellcheck="false" aria-label="cURL command" placeholder="curl -X POST https://api.example.com/items -H 'Content-Type: application/json' -d '{&quot;a&quot;:1}'"></textarea></div>
    <div class="actions"><button id="curl-cancel" class="btn" type="button">Cancel</button><button id="curl-clip" class="btn" type="button">Use clipboard</button><button id="curl-go" class="btn primary" type="button">Import</button></div>
  </div>
</div>
<script nonce="${o.nonce}">
${script}
</script>
</body>
</html>`;
}
