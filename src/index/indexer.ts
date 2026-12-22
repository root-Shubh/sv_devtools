// A small code index: symbols and imports for the project and reference folders. No VS Code imports.
import { limit } from "../limits";
import { promises as fs } from "fs";
import * as path from "path";

export interface CodeSymbol {
  name: string;
  kind: string;
  line: number;
}

export interface IndexedFile {
  path: string; // absolute
  name: string; // shown to people and agents, relative to its root
  text: string;
  symbols: CodeSymbol[];
  imports: string[]; // absolute paths of indexed files
}

const SKIP_DIRS = new Set([
  "node_modules",
  "dist",
  "out",
  "build",
  "target",
  "bin",
  "obj",
  "coverage",
  "vendor",
  "__pycache__",
  "venv"
]);
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|py|java|kt|go|cs|rs|rb|php|c|h|cpp|hpp|swift|scala|sql|sh|vue|svelte)$/i;
// Files that often hold credentials are never read into the index.
const SENSITIVE = /(^\.env|secret|credential|password|\.pem$|\.key$|^id_[a-z0-9]+$)/i;

const SYMBOL_RULES: [string, RegExp][] = [
  [
    "class",
    /^\s*(?:export\s+)?(?:default\s+)?(?:public\s+|private\s+|abstract\s+|final\s+|sealed\s+|data\s+|static\s+)*class\s+([A-Za-z_]\w*)/
  ],
  ["interface", /^\s*(?:export\s+)?(?:public\s+)?(?:interface|trait|protocol)\s+([A-Za-z_]\w*)/],
  ["type", /^\s*(?:export\s+)?(?:pub\s+)?(?:type|enum|struct|record)\s+([A-Za-z_]\w*)/],
  [
    "function",
    /^\s*(?:export\s+)?(?:default\s+)?(?:pub\s+)?(?:async\s+)?(?:function\*?|def|func|fn|fun)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/
  ],
  [
    "function",
    /^\s*(?:export\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_]\w*)\s*(?::[^=]+)?=>/
  ],
  [
    "method",
    /^\s+(?:public|protected|private)\s+(?:static\s+|async\s+|override\s+|final\s+)*(?:[\w<>[\],.?]+\s+)?([A-Za-z_]\w*)\s*\(/
  ]
];

export function extractSymbols(text: string): CodeSymbol[] {
  const found: CodeSymbol[] = [];
  text.split("\n").forEach((line, i) => {
    if (line.length > 400) return;
    for (const [kind, rule] of SYMBOL_RULES) {
      const name = rule.exec(line)?.[1];
      if (name) {
        found.push({ name, kind, line: i + 1 });
        break;
      }
    }
  });
  return found;
}

// Relative JS and TypeScript imports, and Python "from .module import".
export function extractImports(text: string, file: string): string[] {
  const specs: string[] = [];
  if (/\.py$/i.test(file)) {
    for (const m of text.matchAll(/^\s*from\s+(\.+)([\w.]*)\s+import/gm)) {
      specs.push(`${m[1].length === 1 ? "./" : "../".repeat(m[1].length - 1)}${m[2].replace(/\./g, "/")}`);
    }
  } else {
    for (const m of text.matchAll(
      /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["'](\.{1,2}\/[^"']*|\.{1,2})["']/gm
    )) {
      specs.push(m[1]);
    }
  }
  return specs;
}

function resolveImport(spec: string, from: string, known: Set<string>): string | undefined {
  const base = path.resolve(path.dirname(from), spec);
  const stem = base.replace(/\.(js|jsx|mjs|cjs)$/, "");
  const ends = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".py", ".vue", ".svelte"];
  const candidates = [
    base,
    ...ends.map((e) => stem + e),
    ...ends.slice(1).map((e) => path.join(base, `index${e}`)),
    path.join(base, "__init__.py")
  ];
  return candidates.find((c) => known.has(c));
}

async function walk(dir: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (found.length >= limit("index.maxFiles")) return;
    const full = path.join(dir, e.name);
    // Symbolic links are not followed, so the index never leaves the chosen folders.
    if (e.isDirectory() && !e.name.startsWith(".") && !SKIP_DIRS.has(e.name)) await walk(full, found);
    else if (e.isFile() && SOURCE.test(e.name) && !SENSITIVE.test(e.name)) found.push(full);
  }
}

export async function buildIndex(roots: string[]): Promise<IndexedFile[]> {
  const files: IndexedFile[] = [];
  const raw = new Map<string, string[]>();
  for (const root of roots.map((r) => path.resolve(r))) {
    const found: string[] = [];
    await walk(root, found);
    for (const file of found) {
      if (raw.has(file) || files.length >= limit("index.maxFiles")) continue;
      try {
        if ((await fs.stat(file)).size > limit("index.maxFileKB") * 1000) continue;
        const text = await fs.readFile(file, "utf8");
        const rel = path.relative(root, file).split(path.sep).join("/");
        const name = roots.length > 1 ? `${path.basename(root)}/${rel}` : rel;
        raw.set(file, extractImports(text, file));
        files.push({ path: file, name, text, symbols: extractSymbols(text), imports: [] });
      } catch {
        // unreadable file: leave it out
      }
    }
  }
  const known = new Set(raw.keys());
  for (const f of files) {
    const targets = (raw.get(f.path) ?? []).map((s) => resolveImport(s, f.path, known));
    f.imports = [...new Set(targets.filter((t): t is string => !!t && t !== f.path))];
  }
  return files;
}

export function searchSymbols(files: IndexedFile[], query: string, limit = 60): string[] {
  const q = query.toLowerCase();
  return files
    .flatMap((f) => f.symbols.filter((s) => s.name.toLowerCase().includes(q)).map((s) => ({ f, s })))
    .sort((a, b) => a.s.name.length - b.s.name.length)
    .slice(0, limit)
    .map(({ f, s }) => `${s.kind} ${s.name}  ${f.name}:${s.line}  [${f.path}]`);
}

export function searchText(files: IndexedFile[], query: string, limit = 60): string[] {
  const q = query.toLowerCase();
  const hits: string[] = [];
  for (const f of files) {
    const lines = f.text.split("\n");
    for (let i = 0; i < lines.length && hits.length < limit; i++) {
      if (lines[i].toLowerCase().includes(q)) hits.push(`${f.name}:${i + 1}: ${lines[i].trim().slice(0, 200)}`);
    }
    if (hits.length >= limit) break;
  }
  return hits;
}

export function findFile(files: IndexedFile[], name: string): IndexedFile | undefined {
  const wanted = name.replace(/\\/g, "/");
  return files.find((f) => f.name === wanted || f.path === name) ?? files.find((f) => f.name.endsWith(`/${wanted}`));
}

export function related(
  files: IndexedFile[],
  file: IndexedFile
): { imports: IndexedFile[]; importedBy: IndexedFile[] } {
  return {
    imports: files.filter((f) => file.imports.includes(f.path)),
    importedBy: files.filter((f) => f.imports.includes(file.path))
  };
}

// Rebuilds at most twice a minute, when asked.
export function cachedIndex(roots: () => string[], maxAge = 30000): () => Promise<IndexedFile[]> {
  let key = "";
  let at = 0;
  let pending: Promise<IndexedFile[]> | undefined;
  return () => {
    const now = roots();
    if (!pending || key !== now.join("\0") || Date.now() - at > maxAge) {
      key = now.join("\0");
      at = Date.now();
      pending = buildIndex(now);
    }
    return pending;
  };
}
