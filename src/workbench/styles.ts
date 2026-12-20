// Styles for the Toolbox webview. Every colour is derived from VS Code theme variables with color-mix(),
// so dark, light and high-contrast themes keep working. The one fixed colour is the electric accent
// (--tb-accent-base); forced-colors mode swaps it for system colours.

export const TOOLBOX_CSS = String.raw`
  :root {
    color-scheme: light dark;
    --tb-accent-base: #6e56ff;
    --tb-fg: var(--vscode-foreground);
    --tb-bg: var(--vscode-editor-background);
    --tb-muted: var(--vscode-descriptionForeground, color-mix(in srgb, var(--tb-fg) 65%, var(--tb-bg)));
    --tb-hair: color-mix(in srgb, var(--tb-fg) 14%, transparent);
    --tb-hair-strong: color-mix(in srgb, var(--tb-fg) 30%, transparent);
    --tb-surface: color-mix(in srgb, var(--tb-fg) 4%, var(--tb-bg));
    --tb-surface-2: color-mix(in srgb, var(--tb-fg) 8%, var(--tb-bg));
    --tb-accent: var(--tb-accent-base);
    --tb-accent-soft: color-mix(in srgb, var(--tb-accent) 16%, transparent);
    --tb-accent-text: color-mix(in srgb, var(--tb-accent) 52%, var(--tb-fg));
    --tb-ok: var(--vscode-testing-iconPassed, var(--vscode-charts-green, var(--tb-fg)));
    --tb-warn: var(--vscode-editorWarning-foreground, var(--vscode-charts-yellow, var(--tb-fg)));
    --tb-err: var(--vscode-errorForeground, var(--tb-fg));
    --tb-add: var(--vscode-diffEditor-insertedTextBackground, color-mix(in srgb, var(--tb-ok) 22%, transparent));
    --tb-del: var(--vscode-diffEditor-removedTextBackground, color-mix(in srgb, var(--tb-err) 22%, transparent));
    --tb-mono: var(--vscode-editor-font-family, monospace);
    --tb-radius: 8px;
    --tb-radius-sm: 5px;
    --tb-ease: cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  * { box-sizing: border-box; }
  html, body { height: 100%; }
  body {
    margin: 0; overflow: hidden;
    font-family: var(--vscode-font-family); font-size: var(--vscode-font-size);
    color: var(--tb-fg); background: var(--tb-bg);
  }
  button, input, select, textarea { font: inherit; color: inherit; }
  button { cursor: pointer; background: none; border: 0; padding: 0; }
  svg.i { width: 14px; height: 14px; flex: none; fill: none; stroke: currentColor; stroke-width: 1.6;
    stroke-linecap: round; stroke-linejoin: round; }
  .num, .mono { font-family: var(--tb-mono); font-variant-numeric: tabular-nums; }
  :focus-visible { outline: 1px solid var(--vscode-focusBorder, var(--tb-accent)); outline-offset: 1px; }

  .app { display: grid; grid-template-columns: 236px minmax(0, 1fr); height: 100vh; }

  /* Rail */
  .rail { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--tb-hair);
    background: var(--tb-surface); }
  .brand { display: flex; align-items: center; gap: 8px; padding: 18px 16px 12px; font-weight: 600;
    letter-spacing: 0.02em; }
  .brand .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tb-accent);
    box-shadow: 0 0 10px color-mix(in srgb, var(--tb-accent) 70%, transparent); }
  .finder { display: flex; align-items: center; gap: 8px; margin: 0 12px 10px; padding: 7px 10px; width: calc(100% - 24px);
    border: 1px solid var(--tb-hair); border-radius: var(--tb-radius); color: var(--tb-muted); text-align: left;
    background: var(--tb-bg); transition: border-color 120ms var(--tb-ease); }
  .finder:hover { border-color: var(--tb-hair-strong); color: var(--tb-fg); }
  .finder .label { flex: 1; }
  kbd { font-family: var(--tb-mono); font-size: 0.85em; padding: 1px 5px; border: 1px solid var(--tb-hair-strong);
    border-radius: 4px; color: var(--tb-muted); }
  .groups { overflow: auto; padding: 0 8px 16px; min-height: 0; flex: 1; }
  .groups h2 { margin: 16px 10px 4px; font-size: 0.72em; font-weight: 600; letter-spacing: 0.12em;
    text-transform: uppercase; color: var(--tb-muted); }
  .item { position: relative; display: flex; align-items: center; gap: 8px; width: 100%; padding: 5px 10px;
    border-radius: var(--tb-radius-sm); text-align: left; color: var(--tb-fg);
    transition: background 120ms var(--tb-ease); }
  .item:hover { background: var(--tb-surface-2); }
  .item[aria-current="true"] { background: var(--tb-accent-soft); color: var(--tb-accent-text); }
  .item[aria-current="true"]::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px;
    border-radius: 2px; background: var(--tb-accent); }
  .item .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .item svg.i { color: var(--tb-muted); }

  /* Main column */
  .col { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .top { display: flex; align-items: center; gap: 12px; padding: 18px 28px 10px; }
  .top .titles { flex: 1; min-width: 0; }
  .top h1 { margin: 0; font-size: 1.5em; font-weight: 600; letter-spacing: -0.01em; }
  .top .sub { margin-top: 2px; color: var(--tb-muted); font-size: 0.92em; }
  .tag { display: inline-block; padding: 1px 8px; margin-right: 8px; border: 1px solid var(--tb-hair-strong);
    border-radius: 999px; font-size: 0.8em; color: var(--tb-muted); text-transform: uppercase; letter-spacing: 0.08em; }
  .picker { display: none; min-width: 170px; padding: 5px 8px; border: 1px solid var(--tb-hair-strong);
    border-radius: var(--tb-radius-sm); background: var(--tb-bg); }
  .btn { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border: 1px solid var(--tb-hair-strong);
    border-radius: var(--tb-radius-sm); color: var(--tb-fg); background: transparent;
    transition: background 120ms var(--tb-ease), border-color 120ms var(--tb-ease); }
  .btn:hover { background: var(--tb-surface-2); }
  .btn.primary { border-color: var(--tb-accent); background: var(--tb-accent-soft); color: var(--tb-accent-text); }
  .btn.primary:hover { background: color-mix(in srgb, var(--tb-accent) 26%, transparent); }
  .btn.icon { padding: 5px 7px; }
  .btn[aria-pressed="true"] { border-color: var(--tb-accent); color: var(--tb-accent-text); }
  .btn[aria-pressed="true"] svg path { fill: currentColor; }
  .btn[hidden], [hidden] { display: none !important; }

  .options { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 20px; padding: 0 28px 8px; }
  .options:empty { display: none; }
  .opt { display: inline-flex; align-items: center; gap: 8px; color: var(--tb-muted); font-size: 0.92em; }
  .seg { display: inline-flex; border: 1px solid var(--tb-hair-strong); border-radius: var(--tb-radius-sm); overflow: hidden; }
  .seg button { padding: 3px 10px; color: var(--tb-muted); }
  .seg button + button { border-left: 1px solid var(--tb-hair); }
  .seg button[aria-pressed="true"] { background: var(--tb-accent-soft); color: var(--tb-accent-text); }

  .work { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr);
    gap: 16px; padding: 8px 28px 16px; }
  .work.compare { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: minmax(120px, 0.7fr) minmax(0, 1.3fr); }
  .work.compare .result-pane { grid-column: 1 / -1; }
  .pane { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
  .pane-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px;
    padding-bottom: 6px; color: var(--tb-muted); font-size: 0.78em; font-weight: 600; letter-spacing: 0.1em;
    text-transform: uppercase; }
  .pane-head .tools { display: flex; flex-wrap: wrap; justify-content: flex-end; white-space: nowrap; align-items: center; gap: 8px; text-transform: none; letter-spacing: 0; font-weight: 400; }
  textarea { flex: 1; min-height: 0; resize: none; padding: 12px 14px; font-family: var(--tb-mono);
    font-size: var(--vscode-editor-font-size); line-height: 1.5; color: var(--vscode-input-foreground, var(--tb-fg));
    background: var(--tb-surface); border: 1px solid var(--tb-hair); border-radius: var(--tb-radius);
    transition: border-color 120ms var(--tb-ease); }
  textarea:hover { border-color: var(--tb-hair-strong); }
  textarea:focus-visible { border-color: var(--tb-accent); outline: none;
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--tb-accent) 22%, transparent); }
  .result { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--tb-hair); border-radius: var(--tb-radius);
    background: var(--tb-surface); }
  pre.plain { margin: 0; padding: 12px 14px; white-space: pre-wrap; word-break: break-word; font-family: var(--tb-mono);
    font-size: var(--vscode-editor-font-size); line-height: 1.5; color: var(--vscode-editor-foreground, var(--tb-fg)); }
  .empty { padding: 24px; color: var(--tb-muted); }

  /* Status footer */
  .foot { display: flex; align-items: center; gap: 16px; padding: 7px 28px; border-top: 1px solid var(--tb-hair);
    color: var(--tb-muted); font-size: 0.88em; }
  .foot .msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    display: inline-flex; align-items: center; gap: 6px; }
  .foot .stat { font-family: var(--tb-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .foot .err { color: var(--tb-err); }
  .foot .okc { color: var(--tb-ok); }

  /* Chips and cards */
  .chip { display: inline-flex; align-items: center; gap: 6px; padding: 2px 10px; border: 1px solid var(--tb-hair-strong);
    border-radius: 999px; font-size: 0.9em; white-space: nowrap; }
  .chip.ok { color: var(--tb-ok); border-color: color-mix(in srgb, var(--tb-ok) 55%, transparent); }
  .chip.warn { color: var(--tb-warn); border-color: color-mix(in srgb, var(--tb-warn) 55%, transparent); }
  .chip.err { color: var(--tb-err); border-color: color-mix(in srgb, var(--tb-err) 55%, transparent); }
  .chip.info { color: var(--tb-accent-text); border-color: color-mix(in srgb, var(--tb-accent) 55%, transparent); }
  .cards { display: grid; gap: 12px; padding: 14px; }
  .card { border: 1px solid var(--tb-hair); border-radius: var(--tb-radius); background: var(--tb-bg); overflow: hidden; }
  .card > h3 { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 0; padding: 8px 12px;
    font-size: 0.78em; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; color: var(--tb-muted);
    border-bottom: 1px solid var(--tb-hair); }
  .card .body { padding: 10px 12px; }
  .card pre.plain { padding: 0; }
  .card .sub { margin: 8px 0 0; color: var(--tb-muted); }
  .kv { display: grid; grid-template-columns: max-content 1fr; gap: 4px 14px; margin: 0; }
  .kv dt { color: var(--tb-muted); }
  .kv dd { margin: 0; min-width: 0; word-break: break-word; }
  .chiprow { display: flex; flex-wrap: wrap; gap: 8px; }
  .copychip { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 12px; text-align: left;
    border: 1px solid var(--tb-hair); border-radius: var(--tb-radius); background: var(--tb-bg);
    transition: border-color 120ms var(--tb-ease), background 120ms var(--tb-ease); }
  button.copychip:hover { border-color: var(--tb-accent); background: var(--tb-accent-soft); }
  .copychip .k { flex: none; width: 96px; color: var(--tb-muted); font-size: 0.85em; overflow-wrap: anywhere; }
  .zones .copychip .k { width: 150px; }
  .copychip .v { flex: 1; min-width: 0; font-family: var(--tb-mono); font-variant-numeric: tabular-nums; word-break: break-all; }
  .copychip .act { flex: none; color: var(--tb-muted); }

  /* JSON tree */
  .tree { padding: 10px 6px; font-family: var(--tb-mono); font-size: var(--vscode-editor-font-size); line-height: 1.6; }
  .tree .row { display: flex; align-items: baseline; gap: 0; padding-left: calc(var(--d, 0) * 16px + 6px); }
  .tree .row:hover { background: var(--tb-surface-2); }
  .tree .tg { width: 16px; flex: none; color: var(--tb-muted); align-self: center; display: inline-flex; justify-content: center; }
  .tree button.tg svg { transition: transform 120ms var(--tb-ease); }
  .tree button.tg[aria-expanded="true"] svg { transform: rotate(90deg); }
  .tree .k { color: var(--tb-accent-text); }
  .tree .s { color: var(--vscode-debugTokenExpression-string, var(--tb-fg)); }
  .tree .n { color: var(--vscode-debugTokenExpression-number, var(--tb-fg)); }
  .tree .b, .tree .z { color: var(--vscode-debugTokenExpression-boolean, var(--tb-accent-text)); }
  .tree .sum, .tree .p { color: var(--tb-muted); }
  .tree .p { margin-right: 6px; }
  .tree .sum { margin-left: 2px; }
  .tree .more { margin-left: calc(var(--d, 0) * 16px + 28px); color: var(--tb-accent-text); text-decoration: underline; }
  .errbox { margin: 14px; border: 1px solid color-mix(in srgb, var(--tb-err) 55%, transparent); border-radius: var(--tb-radius);
    overflow: hidden; }
  .errbox .head { display: flex; align-items: center; gap: 8px; padding: 8px 12px; color: var(--tb-err);
    background: color-mix(in srgb, var(--tb-err) 10%, transparent); }
  .errbox pre { margin: 0; padding: 8px 0; font-family: var(--tb-mono); font-size: var(--vscode-editor-font-size); }
  .errbox .ln { display: flex; gap: 12px; padding: 0 12px; white-space: pre; }
  .errbox .ln .g { width: 3ch; text-align: right; color: var(--tb-muted); flex: none; }
  .errbox .ln.hit { background: color-mix(in srgb, var(--tb-err) 14%, transparent); }
  .errbox .caret { color: var(--tb-err); }

  /* Diff */
  .sbs { font-family: var(--tb-mono); font-size: var(--vscode-editor-font-size); line-height: 1.55; min-width: max-content; }
  .sbs .dr { display: grid; grid-template-columns: 4ch 2ch minmax(0, 1fr) 4ch 2ch minmax(0, 1fr); border-bottom: 1px solid transparent; }
  .sbs .c { padding: 0 8px; white-space: pre-wrap; word-break: break-word; }
  .sbs .g { padding: 0 4px; text-align: right; color: var(--tb-muted); font-variant-numeric: tabular-nums; }
  .sbs .m { text-align: center; color: var(--tb-muted); }
  .sbs .del .c.l, .sbs .del .m.l, .sbs .chg .c.l, .sbs .chg .m.l { background: var(--tb-del); }
  .sbs .add .c.r, .sbs .add .m.r, .sbs .chg .c.r, .sbs .chg .m.r { background: var(--tb-add); }
  .sbs .gap { padding: 3px 12px; color: var(--tb-muted); background: var(--tb-surface-2); text-align: center; font-size: 0.9em; }
  .sbs .g.rt { border-left: 1px solid var(--tb-hair); }
  .summary { display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--tb-hair); }
  .jd { display: grid; grid-template-columns: max-content minmax(0, 1fr) minmax(0, 1fr); font-family: var(--tb-mono);
    font-size: var(--vscode-editor-font-size); }
  .jd > div { padding: 6px 12px; border-bottom: 1px solid var(--tb-hair); word-break: break-all; }
  .jd .h { color: var(--tb-muted); font-family: var(--vscode-font-family); font-size: 0.78em; font-weight: 600;
    letter-spacing: 0.1em; text-transform: uppercase; }
  .jd .a { background: var(--tb-add); }
  .jd .d { background: var(--tb-del); }

  /* Timestamp */
  .hero { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; padding: 18px 16px 6px; }
  .hero .big { font-family: var(--tb-mono); font-size: 2em; font-variant-numeric: tabular-nums; letter-spacing: -0.02em; }
  .hero .rel { color: var(--tb-accent-text); font-size: 1.1em; }
  .zones { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; padding: 10px 14px 16px; }

  /* Command bar */
  .scrim { position: fixed; inset: 0; display: flex; justify-content: center; align-items: flex-start; padding-top: 12vh;
    background: color-mix(in srgb, var(--tb-bg) 55%, transparent); backdrop-filter: blur(3px); z-index: 10; }
  .scrim[hidden] { display: none; }
  .bar { width: min(620px, calc(100vw - 32px)); max-height: 70vh; display: flex; flex-direction: column;
    border: 1px solid var(--tb-hair-strong); border-radius: 12px; background: var(--vscode-quickInput-background, var(--tb-bg));
    box-shadow: 0 18px 60px color-mix(in srgb, black 45%, transparent), 0 0 0 1px var(--tb-accent-soft);
    overflow: hidden; animation: pop 140ms var(--tb-ease); }
  .bar input { width: 100%; padding: 14px 18px; border: 0; border-bottom: 1px solid var(--tb-hair); background: transparent;
    font-size: 1.15em; outline: none; }
  .bar ul { list-style: none; margin: 0; padding: 6px; overflow: auto; }
  .bar li.sec { padding: 8px 12px 3px; font-size: 0.72em; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase;
    color: var(--tb-muted); }
  .bar li.opt { display: flex; align-items: center; gap: 10px; padding: 7px 12px; border-radius: var(--tb-radius-sm); cursor: pointer; }
  .bar li.opt .nm { white-space: nowrap; }
  .bar li.opt .hn { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tb-muted);
    font-size: 0.88em; }
  .bar li.opt[aria-selected="true"] { background: var(--tb-accent-soft); box-shadow: inset 2px 0 0 var(--tb-accent); }
  .bar .keys { display: flex; gap: 14px; padding: 7px 16px; border-top: 1px solid var(--tb-hair); color: var(--tb-muted);
    font-size: 0.85em; }
  .bar .none { padding: 18px; color: var(--tb-muted); }
  @keyframes pop { from { opacity: 0; transform: translateY(-6px) scale(0.99); } to { opacity: 1; transform: none; } }

  /* Magic: suggestion strip, chain, recipe steps */
  .hint { display: flex; align-items: center; gap: 10px; margin: 0 28px 8px; padding: 6px 8px 6px 12px;
    border: 1px solid color-mix(in srgb, var(--tb-accent) 55%, transparent); border-radius: var(--tb-radius);
    background: var(--tb-accent-soft); color: var(--tb-accent-text); }
  .hint .ht { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .field { padding: 4px 8px; border: 1px solid var(--tb-hair-strong); border-radius: var(--tb-radius-sm);
    background: var(--vscode-input-background, var(--tb-bg)); color: var(--vscode-input-foreground, var(--tb-fg)); min-width: 0; }
  input.field { min-width: 160px; }
  .btn:disabled, .btn.icon:disabled { opacity: 0.45; cursor: default; }
  .chain { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .chain .sep { color: var(--tb-muted); font-family: var(--tb-mono); }
  .steprow { display: flex; gap: 8px; margin-top: 10px; }
  .importbox textarea { width: 100%; min-height: 110px; }
  .step { border: 1px solid var(--tb-hair); border-radius: var(--tb-radius); background: var(--tb-bg); overflow: hidden; }
  .step.off { opacity: 0.7; border-style: dashed; }
  .step.bad { border-color: var(--tb-err); box-shadow: inset 3px 0 0 var(--tb-err); }
  .step .shead { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 8px 12px; }
  .step .n { width: 22px; height: 22px; display: inline-flex; align-items: center; justify-content: center; flex: none;
    border: 1px solid var(--tb-hair-strong); border-radius: 50%; font-size: 0.85em; color: var(--tb-muted); }
  .step .nm { font-weight: 600; }
  .step .ctl { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; }
  .step .sfields { display: flex; flex-wrap: wrap; gap: 8px 14px; padding: 0 12px 10px; }
  .step .serr { display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px; color: var(--tb-err);
    border-top: 1px solid var(--tb-hair); background: color-mix(in srgb, var(--tb-err) 10%, transparent); word-break: break-word; }
  .step .tog { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 12px; text-align: left;
    color: var(--tb-muted); border-top: 1px solid var(--tb-hair); }
  .step .tog:hover { background: var(--tb-surface-2); color: var(--tb-fg); }
  canvas.decoded { display: block; max-width: 100%; max-height: 320px; margin: 8px 0; border: 1px solid var(--tb-hair-strong); }
  .step .tog svg { transition: transform 120ms var(--tb-ease); }
  .step .tog[aria-expanded="true"] svg { transform: rotate(90deg); }
  .step .sout { padding: 8px 12px; border-top: 1px solid var(--tb-hair); background: var(--tb-surface); max-height: 260px; overflow: auto; }
  .step .sout pre.plain { padding: 0; }

  @media (max-width: 760px) {
    .app { grid-template-columns: 1fr; }
    .rail { display: none; }
    .picker { display: block; }
    .work, .work.compare { grid-template-columns: 1fr; grid-template-rows: none; grid-auto-rows: minmax(220px, 1fr); overflow: auto; }
    .top, .options, .work, .foot { padding-left: 16px; padding-right: 16px; }
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
  @media (forced-colors: active) {
    :root { --tb-accent: Highlight; --tb-accent-soft: Canvas; --tb-accent-text: LinkText; --tb-hair: CanvasText;
      --tb-hair-strong: CanvasText; --tb-ok: CanvasText; --tb-warn: CanvasText; --tb-err: CanvasText;
      --tb-add: Canvas; --tb-del: Canvas; --tb-muted: CanvasText; }
    .item[aria-current="true"], .bar li.opt[aria-selected="true"], .btn[aria-pressed="true"], .seg button[aria-pressed="true"] {
      outline: 2px solid Highlight; outline-offset: -2px; }
    .sbs .add .c.r, .sbs .chg .c.r { border-left: 3px solid CanvasText; }
    .sbs .del .c.l, .sbs .chg .c.l { border-left: 3px double CanvasText; }
    .brand .dot { box-shadow: none; forced-color-adjust: none; background: Highlight; }
    .bar { box-shadow: none; }
    .step.bad { border-width: 3px; box-shadow: none; }
    .step.off { border-style: dashed; opacity: 1; }
    .hint { border-color: CanvasText; }
    .btn:disabled { opacity: 1; color: GrayText; border-color: GrayText; }
  }
`;
