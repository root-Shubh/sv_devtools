// The Code Map view: one file in the middle, what imports it on the left, what it imports on the right.
export function buildMapHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">
  * { box-sizing: border-box; }
  body { margin:0; height:100vh; display:flex; font-family:var(--vscode-font-family); font-size:var(--vscode-font-size);
    color:var(--vscode-foreground); background:var(--vscode-editor-background); overflow:hidden; }
  aside { width:260px; flex:none; display:flex; flex-direction:column; border-right:1px solid var(--vscode-widget-border, var(--vscode-panel-border));
    background:var(--vscode-sideBar-background); }
  input { margin:12px; padding:6px 10px; font:inherit; border-radius:6px; color:var(--vscode-input-foreground);
    background:var(--vscode-input-background); border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); }
  #list { overflow:auto; padding:0 8px 12px; }
  button { font:inherit; cursor:pointer; border:0; border-radius:6px; background:transparent; color:inherit; text-align:left; }
  button:focus-visible, input:focus-visible { outline:1px solid var(--vscode-focusBorder); }
  #list button { display:flex; justify-content:space-between; gap:8px; width:100%; padding:4px 8px; }
  #list button:hover { background:var(--vscode-list-hoverBackground); }
  #list button[aria-current="true"] { background:var(--vscode-list-activeSelectionBackground); color:var(--vscode-list-activeSelectionForeground); }
  main { flex:1; min-width:0; overflow:auto; padding:16px 20px; }
  h1 { margin:0; font-size:1.3em; word-break:break-all; }
  h2 { font-size:.75em; letter-spacing:.08em; text-transform:uppercase; color:var(--vscode-descriptionForeground); }
  p, small { color:var(--vscode-descriptionForeground); }
  .focus strong { display:block; }
  /* Connectors, so the three columns read as a graph. */
  .graph button.card { position:relative; }
  .graph > section:first-child button.card::after, .graph > section:last-child button.card::before {
    content:""; position:absolute; top:50%; width:15px; border-top:2px solid var(--vscode-progressBar-background); }
  .graph > section:first-child button.card::after { left:100%; }
  .graph > section:last-child button.card::before { right:100%; }
  @media (max-width:720px) { .graph button.card::before, .graph button.card::after { display:none; } }
  .graph { display:grid; grid-template-columns:1fr 1fr 1fr; gap:28px; align-items:start; margin-top:12px; }
  .card { display:block; width:100%; margin-bottom:8px; padding:8px 10px; word-break:break-all;
    border:1px solid var(--vscode-widget-border, var(--vscode-panel-border)); background:var(--vscode-editorWidget-background); }
  button.card:hover { border-color:var(--vscode-focusBorder); }
  .focus { border:2px solid var(--vscode-focusBorder); border-radius:10px; }
  .primary { padding:5px 12px; margin-top:8px; color:var(--vscode-button-foreground); background:var(--vscode-button-background); }
  .symbol { display:block; padding:2px 0; }
  @media (max-width:720px) { aside { width:170px; } .graph { grid-template-columns:1fr; } }
</style>
</head>
<body>
<aside>
  <input id="search" type="search" placeholder="Search files or symbols" aria-label="Search files or symbols">
  <div id="list"></div>
</aside>
<main id="main"><p>Indexing...</p></main>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  let files = [], chosen = -1;
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  const button = (cls, text, click) => { const b = make("button", cls, text); b.type = "button"; b.onclick = click; return b; };

  function drawList() {
    const q = $("search").value.trim().toLowerCase();
    $("list").replaceChildren(...files
      .map((f, i) => ({ f, i }))
      .filter(({ f }) => !q || f.name.toLowerCase().includes(q) || f.symbols.some((s) => s.name.toLowerCase().includes(q)))
      .sort((a, b) => b.f.importedBy.length - a.f.importedBy.length || a.f.name.localeCompare(b.f.name))
      .slice(0, 300)
      .map(({ f, i }) => {
        const b = button("", "", () => choose(i));
        b.title = f.name + " (imported by " + f.importedBy.length + " files)";
        b.setAttribute("aria-current", String(i === chosen));
        b.append(make("span", "", f.name.split("/").pop()), make("small", "", f.importedBy.length || ""));
        return b;
      }));
  }

  function column(title, indexes) {
    const col = make("section");
    col.append(make("h2", "", title + " (" + indexes.length + ")"));
    col.append(...indexes.map((i) => button("card", files[i].name, () => choose(i))));
    if (!indexes.length) col.append(make("p", "", "None found"));
    return col;
  }

  function choose(i) {
    chosen = i;
    const f = files[i];
    const middle = make("section");
    middle.append(make("h2", "", "Selected file"));
    const card = make("div", "card focus");
    card.append(make("strong", "", f.name));
    card.append(button("primary", "Open file", () => vscode.postMessage({ type: "open", index: i })));
    middle.append(card, make("h2", "", "Symbols (" + f.symbols.length + ")"));
    middle.append(...f.symbols.slice(0, 60).map((s) =>
      button("symbol", s.kind + " " + s.name + " : " + s.line, () => vscode.postMessage({ type: "open", index: i, line: s.line }))));
    const graph = make("div", "graph");
    graph.append(column("Imported by", f.importedBy), middle, column("Imports", f.imports));
    $("main").replaceChildren(make("h1", "", f.name.split("/").pop()), graph);
    drawList();
  }

  $("search").addEventListener("input", drawList);
  window.addEventListener("message", ({ data }) => {
    if (data.type !== "index") return;
    files = data.files;
    if (!files.length) return $("main").replaceChildren(make("p", "", "No source files found. Open a folder first."));
    // Start at the most imported file: usually the centre of the project.
    const start = files.reduce((best, f, i) => (f.importedBy.length > files[best].importedBy.length ? i : best), 0);
    choose(start);
  });
  vscode.postMessage({ type: "ready" });
</script>
</body>
</html>`;
}

export interface MapFile {
  name: string;
  symbols: { name: string; kind: string; line: number }[];
  imports: number[];
  importedBy: number[];
}

export function toMapFiles(
  files: { name: string; path: string; imports: string[]; symbols: MapFile["symbols"] }[]
): MapFile[] {
  const at = new Map(files.map((f, i) => [f.path, i]));
  const out: MapFile[] = files.map((f) => ({
    name: f.name,
    symbols: f.symbols,
    imports: f.imports.map((p) => at.get(p)).filter((i): i is number => i !== undefined),
    importedBy: []
  }));
  out.forEach((f, i) => f.imports.forEach((t) => out[t].importedBy.push(i)));
  return out;
}
