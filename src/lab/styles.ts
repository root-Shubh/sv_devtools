// Styles for the Color and Data Lab views. Same variables as the Toolbox (see workbench/styles.ts).
// Swatches and heat cells keep their own colours in forced-colors mode, and every status also shows an
// icon and a word, so nothing depends on colour alone.

export const LAB_CSS = String.raw`
  .work.compare.solo > .pane:first-child { grid-column: 1 / -1; }
  .work.compare.lab { grid-template-rows: minmax(84px, 0.2fr) minmax(0, 1fr); }
  .convgrid { grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); }
  .swatch { display: inline-block; width: 14px; height: 14px; border-radius: 3px; border: 1px solid var(--tb-hair-strong);
    vertical-align: middle; flex: none; forced-color-adjust: none; }
  .swatch.sm { width: 12px; height: 12px; }
  .swatch.tile { display: block; width: 100%; height: 36px; border-radius: var(--tb-radius-sm); }
  .ptable td .swatch.tile { width: 40px; height: 18px; }
  .lab-hero { display: flex; gap: 16px; align-items: center; padding: 0 2px; }
  .bigswatch { width: 112px; height: 84px; border-radius: var(--tb-radius); border: 1px solid var(--tb-hair-strong);
    flex: none; forced-color-adjust: none;
    background-image: linear-gradient(45deg, var(--tb-hair) 25%, transparent 25%, transparent 75%, var(--tb-hair) 75%), linear-gradient(45deg, var(--tb-hair) 25%, transparent 25%, transparent 75%, var(--tb-hair) 75%);
    background-size: 12px 12px; background-position: 0 0, 6px 6px; }
  .lab-meta { min-width: 0; }
  .lab-hex { font-size: 1.8em; letter-spacing: -0.01em; }
  .lab-sub { margin-top: 4px; color: var(--tb-muted); display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .crows { display: grid; gap: 8px; }
  .crow { display: grid; grid-template-columns: 56px minmax(150px, 220px) 1fr; gap: 12px; align-items: center; }
  .sample { display: inline-flex; align-items: center; justify-content: center; width: 52px; height: 36px; border-radius: var(--tb-radius-sm);
    border: 1px solid var(--tb-hair-strong); font-weight: 600; font-size: 1.15em; forced-color-adjust: none; }
  .clabel .ratio { color: var(--tb-muted); }
  .ramp { display: grid; grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 8px; }
  .rstep { display: flex; flex-direction: column; gap: 2px; align-items: stretch; text-align: left; padding: 4px;
    border: 1px solid transparent; border-radius: var(--tb-radius-sm); position: relative; }
  .rstep:hover { border-color: var(--tb-accent); background: var(--tb-accent-soft); }
  .rl { color: var(--tb-muted); font-size: 0.85em; }
  .rh { font-size: 0.85em; }
  .rb { position: absolute; top: 8px; right: 8px; padding: 0 6px; border-radius: 999px; font-size: 0.72em;
    background: var(--tb-bg); border: 1px solid var(--tb-hair-strong); }
  .cvd { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; }
  .cvditem { display: flex; flex-direction: column; gap: 2px; }

  .mwrap { overflow: auto; }
  table.ptable, table.matrix, table.dtable { border-collapse: collapse; width: 100%; }
  .ptable th, .ptable td { padding: 6px 10px; text-align: left; border-bottom: 1px solid var(--tb-hair); vertical-align: top; }
  .ptable th { color: var(--tb-muted); font-size: 0.78em; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; white-space: nowrap; }
  .ptable td.dim, .ptable .dim { color: var(--tb-muted); }
  .ptable.checks td:last-child { min-width: 260px; }
  .actions { margin-top: 10px; display: flex; gap: 8px; }
  .fixlist { display: grid; gap: 4px; margin-top: 8px; }
  .fixitem { display: flex; align-items: center; gap: 8px; }
  .tabrow { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }

  table.matrix th { padding: 3px 6px; font-weight: 400; white-space: nowrap; color: var(--tb-muted); }
  table.matrix th .swatch { margin-right: 4px; }
  table.matrix td { padding: 4px 8px; text-align: right; min-width: 52px; border: 2px solid transparent; forced-color-adjust: none; }
  table.matrix td.diag { background: var(--tb-surface-2); }
  table.matrix td.adj { border-color: var(--tb-hair-strong); }
  table.matrix td.low { font-weight: 700; border-style: dashed; border-color: var(--tb-fg); }

  .tbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 10px 14px; border-bottom: 1px solid var(--tb-hair); }
  .tbar .grow { flex: 1; }
  .tfilter, .tcol { padding: 4px 8px; border: 1px solid var(--tb-hair-strong); border-radius: var(--tb-radius-sm);
    background: var(--vscode-input-background, var(--tb-bg)); color: var(--vscode-input-foreground, var(--tb-fg)); }
  .tfilter { min-width: 160px; }
  .tstats { border-bottom: 1px solid var(--tb-hair); }
  .tstats > summary { cursor: pointer; padding: 8px 14px; color: var(--tb-muted); }
  .badge { display: inline-block; padding: 0 6px; border: 1px solid var(--tb-hair-strong); border-radius: 4px; font-size: 0.75em;
    font-weight: 400; letter-spacing: 0; text-transform: none; color: var(--tb-muted); }
  .hist { width: 150px; }
  .hist .bars { display: flex; align-items: flex-end; gap: 2px; height: 28px; border-bottom: 1px solid var(--tb-hair-strong); }
  .hist .bar { flex: 1; max-width: 8px; background: var(--tb-accent); border-radius: 2px 2px 0 0; forced-color-adjust: none; }
  .hist .ends { display: flex; justify-content: space-between; gap: 6px; color: var(--tb-muted); font-size: 0.8em; }
  .hist .ends span { overflow: hidden; text-overflow: ellipsis; max-width: 70px; }
  .tscroll { overflow: auto; max-height: 100%; }
  table.dtable { table-layout: fixed; width: max-content; min-width: 100%; font-family: var(--tb-mono);
    font-size: var(--vscode-editor-font-size); }
  .dtable th { position: sticky; top: 0; z-index: 1; background: var(--tb-surface-2); text-align: left; padding: 0;
    border-bottom: 1px solid var(--tb-hair-strong); font-family: var(--vscode-font-family); font-size: 0.9em; }
  .dtable th.rn { padding: 6px 8px; text-align: right; color: var(--tb-muted); }
  .dtable .hbtn { display: flex; align-items: center; gap: 6px; width: 100%; padding: 6px 14px 6px 8px; text-align: left; overflow: hidden; }
  .dtable .hbtn:hover { background: var(--tb-accent-soft); }
  .dtable .hname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .dtable .arrow { margin-left: auto; color: var(--tb-accent-text); display: inline-flex; }
  .dtable .rs { position: absolute; right: 0; top: 0; bottom: 0; width: 8px; cursor: col-resize; border-right: 2px solid var(--tb-hair-strong); }
  .dtable .rs:hover, .dtable .rs:focus-visible { border-right-color: var(--tb-accent); }
  .dtable td { padding: 3px 8px; border-bottom: 1px solid var(--tb-hair); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dtable td.rn { text-align: right; color: var(--tb-muted); }
  .dtable td.r { text-align: right; }
  .dtable td.z { color: var(--tb-muted); font-style: italic; }
  .dtable tbody tr:hover td { background: var(--tb-surface-2); }

  @media (forced-colors: active) {
    .rstep:hover { outline: 2px solid Highlight; }
    table.matrix td { border-color: CanvasText; }
    table.matrix td.adj { border-style: solid; }
    table.matrix td.low { border-style: dashed; border-width: 2px; }
    .hist .bar { background: Highlight; }
  }
`;
