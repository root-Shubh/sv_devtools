// A TOML 1.0 reader and writer for the data converter. No dependency, no VS Code imports.
//
// Reader: comments, bare, quoted and dotted keys, basic and literal strings (also multi-line),
// integers (decimal, hex, octal, binary, underscores), floats, booleans, dates and times (kept as
// text), arrays (also multi-line, with comments), inline tables, [tables] and [[arrays of tables]].
// Float values inf and nan have no JSON form and are rejected with a clear message.

export class TomlError extends Error {
  constructor(
    message: string,
    public line: number
  ) {
    super(`TOML line ${line}: ${message}`);
  }
}

const MAX_DEPTH = 100;
type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// Tables made by [headers] are tracked so a header cannot be redefined.
class Reader {
  private i = 0;
  private line = 1;
  constructor(private s: string) {}

  private err(m: string): never {
    throw new TomlError(m, this.line);
  }
  private eof(): boolean {
    return this.i >= this.s.length;
  }
  private peek(): string {
    return this.s[this.i] ?? "";
  }
  private skipSpace(): void {
    while (this.peek() === " " || this.peek() === "\t") this.i++;
  }
  private skipComment(): void {
    if (this.peek() === "#") while (!this.eof() && this.peek() !== "\n") this.i++;
  }
  private newline(): boolean {
    if (this.peek() === "\r" && this.s[this.i + 1] === "\n") this.i++;
    if (this.peek() === "\n") {
      this.i++;
      this.line++;
      return true;
    }
    return false;
  }
  // Whitespace, comments and newlines (used inside arrays and between statements).
  private skipBlank(): void {
    for (;;) {
      this.skipSpace();
      this.skipComment();
      if (!this.newline()) return;
    }
  }

  parse(): Obj {
    const root: Obj = {};
    let table: Obj = root;
    const defined = new Set<string>();
    const inline = new WeakSet<object>();
    for (;;) {
      this.skipBlank();
      if (this.eof()) return root;
      if (this.peek() === "[") {
        const isArray = this.s[this.i + 1] === "[";
        this.i += isArray ? 2 : 1;
        const path = this.keyPath();
        this.skipSpace();
        if (isArray) {
          if (this.peek() !== "]" || this.s[this.i + 1] !== "]")
            this.err("expected ]] to close the array of tables header");
          this.i += 2;
        } else {
          if (this.peek() !== "]") this.err("expected ] to close the table header");
          this.i++;
        }
        table = this.openTable(root, path, isArray, defined, inline);
      } else {
        const path = this.keyPath();
        this.skipSpace();
        if (this.peek() !== "=") this.err("expected = after the key");
        this.i++;
        this.skipSpace();
        const value = this.value(0);
        this.assign(table, path, value, inline);
      }
      this.skipSpace();
      this.skipComment();
      if (!this.eof() && !this.newline()) this.err("expected the end of the line");
    }
  }

  private keyPath(): string[] {
    const path: string[] = [];
    for (;;) {
      this.skipSpace();
      const c = this.peek();
      if (c === '"') path.push(this.basicString());
      else if (c === "'") path.push(this.literalString());
      else {
        const m = /^[A-Za-z0-9_-]+/.exec(this.s.slice(this.i, this.i + 200));
        if (!m) this.err(c === "" ? "expected a key" : `unexpected "${c}" where a key should be`);
        path.push(m[0]);
        this.i += m[0].length;
      }
      this.skipSpace();
      if (this.peek() === ".") this.i++;
      else return path;
    }
  }

  private openTable(root: Obj, path: string[], isArray: boolean, defined: Set<string>, inline: WeakSet<object>): Obj {
    let cur: Obj = root;
    for (let k = 0; k < path.length; k++) {
      const key = path[k];
      const last = k === path.length - 1;
      const existing = cur[key];
      if (last && isArray) {
        if (existing === undefined) cur[key] = [];
        const arr = cur[key];
        if (!Array.isArray(arr)) this.err(`"${path.join(".")}" is already defined and is not an array of tables`);
        const fresh: Obj = {};
        arr.push(fresh);
        return fresh;
      }
      if (existing === undefined) {
        cur[key] = {};
        cur = cur[key] as Obj;
      } else if (Array.isArray(existing) && existing.length && isObj(existing[existing.length - 1]) && !last) {
        cur = existing[existing.length - 1] as Obj;
      } else if (isObj(existing)) {
        if (inline.has(existing)) this.err(`"${path.join(".")}" is an inline table and cannot be extended`);
        cur = existing;
      } else this.err(`"${path.slice(0, k + 1).join(".")}" is already defined as a value`);
      if (last) {
        const id = path.join("\u0000");
        if (defined.has(id)) this.err(`table [${path.join(".")}] is defined twice`);
        defined.add(id);
      }
    }
    return cur;
  }

  private assign(table: Obj, path: string[], value: unknown, inline: WeakSet<object>): void {
    let cur = table;
    for (let k = 0; k < path.length - 1; k++) {
      const existing = cur[path[k]];
      if (existing === undefined) cur[path[k]] = {};
      else if (!isObj(existing) || inline.has(existing))
        this.err(`"${path.slice(0, k + 1).join(".")}" is already defined as a value`);
      cur = cur[path[k]] as Obj;
    }
    const key = path[path.length - 1];
    if (Object.prototype.hasOwnProperty.call(cur, key)) this.err(`duplicate key "${path.join(".")}"`);
    cur[key] = value;
    if (isObj(value) && this.lastInline === value) inline.add(value);
  }

  private lastInline: Obj | undefined;

  private value(depth: number): unknown {
    if (depth > MAX_DEPTH) this.err("nesting is too deep");
    const c = this.peek();
    if (c === '"') {
      if (this.s.startsWith('"""', this.i)) return this.multiBasic();
      return this.basicString();
    }
    if (c === "'") {
      if (this.s.startsWith("'''", this.i)) return this.multiLiteral();
      return this.literalString();
    }
    if (c === "[") return this.array(depth);
    if (c === "{") return this.inlineTable(depth);
    return this.bare();
  }

  private bare(): unknown {
    const m = /^[^\s,\]}#]+/.exec(this.s.slice(this.i, this.i + 80));
    if (!m) this.err("expected a value");
    let tok = m[0];
    // A date and time may have a space between the date and the time.
    const dt = /^\d{4}-\d{2}-\d{2}[ ]\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?/.exec(
      this.s.slice(this.i, this.i + 40)
    );
    if (dt) tok = dt[0];
    this.i += tok.length;
    if (tok === "true") return true;
    if (tok === "false") return false;
    if (/^[-+]?(inf|nan)$/.test(tok)) this.err(`${tok} cannot be written in JSON`);
    if (
      /^\d{4}-\d{2}-\d{2}([Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:\d{2})?)?$/.test(tok) ||
      /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(tok)
    )
      return tok;
    const clean = tok.replace(/_/g, "");
    if (/^_|_$|__/.test(tok)) this.err(`bad number "${tok}"`);
    if (/^[-+]?(0|[1-9]\d*)$/.test(clean)) {
      const n = Number(clean);
      return Number.isSafeInteger(n) ? n : this.err(`integer "${tok}" is too large for JSON`);
    }
    if (/^0x[0-9a-fA-F]+$/.test(clean)) return Number(clean);
    if (/^0o[0-7]+$/.test(clean)) return parseInt(clean.slice(2), 8);
    if (/^0b[01]+$/.test(clean)) return parseInt(clean.slice(2), 2);
    if (/^[-+]?(0|[1-9]\d*)(\.\d+)?([eE][-+]?\d+)?$/.test(clean) && /[.eE]/.test(clean)) return Number(clean);
    return this.err(`cannot read the value "${tok.slice(0, 30)}" (strings need quotes)`);
  }

  private escape(): string {
    const c = this.s[this.i++];
    const map: Record<string, string> = {
      b: "\b",
      t: "\t",
      n: "\n",
      f: "\f",
      r: "\r",
      '"': '"',
      "\\": "\\",
      e: "\x1b"
    };
    if (c in map) return map[c];
    if (c === "u" || c === "U") {
      const len = c === "u" ? 4 : 8;
      const hex = this.s.slice(this.i, this.i + len);
      if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) this.err("bad unicode escape");
      this.i += len;
      return String.fromCodePoint(parseInt(hex, 16));
    }
    return this.err(`unknown escape \\${c ?? ""}`);
  }

  private basicString(): string {
    this.i++;
    let out = "";
    for (;;) {
      if (this.eof() || this.peek() === "\n") this.err("unterminated string");
      const c = this.s[this.i++];
      if (c === '"') return out;
      out += c === "\\" ? this.escape() : c;
    }
  }

  private literalString(): string {
    this.i++;
    const end = this.s.indexOf("'", this.i);
    const nl = this.s.indexOf("\n", this.i);
    if (end < 0 || (nl >= 0 && nl < end)) this.err("unterminated string");
    const out = this.s.slice(this.i, end);
    this.i = end + 1;
    return out;
  }

  private multiBasic(): string {
    this.i += 3;
    if (this.peek() === "\r") this.i++;
    if (this.peek() === "\n") {
      this.i++;
      this.line++;
    }
    let out = "";
    for (;;) {
      if (this.eof()) this.err("unterminated multi-line string");
      if (this.s.startsWith('"""', this.i)) {
        let n = 3;
        while (this.s[this.i + n] === '"' && n < 5) n++;
        out += '"'.repeat(n - 3);
        this.i += n;
        return out;
      }
      const c = this.s[this.i++];
      if (c === "\n") this.line++;
      if (c === "\\") {
        // A backslash at the end of a line trims the newline and the whitespace after it.
        const m = /^[ \t]*\r?\n[ \t\r\n]*/.exec(this.s.slice(this.i));
        if (m) {
          this.line += (m[0].match(/\n/g) ?? []).length;
          this.i += m[0].length;
        } else out += this.escape();
      } else out += c;
    }
  }

  private multiLiteral(): string {
    this.i += 3;
    if (this.peek() === "\r") this.i++;
    if (this.peek() === "\n") {
      this.i++;
      this.line++;
    }
    const end = this.s.indexOf("'''", this.i);
    if (end < 0) this.err("unterminated multi-line string");
    let stop = end;
    while (this.s[stop + 3] === "'" && stop - end < 2) stop++;
    const out = this.s.slice(this.i, stop);
    this.line += (out.match(/\n/g) ?? []).length;
    this.i = stop + 3;
    return out;
  }

  private array(depth: number): unknown[] {
    this.i++;
    const out: unknown[] = [];
    for (;;) {
      this.skipBlank();
      if (this.peek() === "]") {
        this.i++;
        return out;
      }
      if (this.eof()) this.err("missing ] to close the array");
      out.push(this.value(depth + 1));
      this.skipBlank();
      if (this.peek() === ",") this.i++;
      else if (this.eof()) this.err("missing ] to close the array");
      else if (this.peek() !== "]") this.err("expected , or ] in the array");
    }
  }

  private inlineTable(depth: number): Obj {
    this.i++;
    const out: Obj = {};
    const inl = new WeakSet<object>();
    this.skipSpace();
    if (this.peek() === "}") {
      this.i++;
      this.lastInline = out;
      return out;
    }
    for (;;) {
      this.skipSpace();
      const path = this.keyPath();
      this.skipSpace();
      if (this.peek() !== "=") this.err("expected = in the inline table");
      this.i++;
      this.skipSpace();
      const v = this.value(depth + 1);
      this.assign(out, path, v, inl);
      this.skipSpace();
      if (this.peek() === ",") this.i++;
      else if (this.peek() === "}") {
        this.i++;
        this.lastInline = out;
        return out;
      } else this.err("expected , or } in the inline table");
    }
  }
}

export function parseToml(text: string): Obj {
  return new Reader(text.replace(/^\uFEFF/, "")).parse();
}

// ---- Writer ----

const BARE = /^[A-Za-z0-9_-]+$/;
const keyText = (k: string): string => (BARE.test(k) ? k : JSON.stringify(k));

function scalar(v: unknown, path: string): string {
  if (v === null || v === undefined) throw new Error(`TOML has no null: "${path}" is null. Remove it or use a string.`);
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") return String(v);
  if (typeof v === "boolean") return String(v);
  throw new Error(`Cannot write "${path}" as TOML.`);
}

function inlineValue(v: unknown, path: string, depth: number): string {
  if (depth > MAX_DEPTH) throw new Error("Data is nested too deeply.");
  if (Array.isArray(v)) return "[" + v.map((x, i) => inlineValue(x, `${path}[${i}]`, depth + 1)).join(", ") + "]";
  if (isObj(v)) {
    const parts = Object.entries(v).map(([k, x]) => `${keyText(k)} = ${inlineValue(x, path + "." + k, depth + 1)}`);
    return parts.length ? "{ " + parts.join(", ") + " }" : "{}";
  }
  return scalar(v, path);
}

const isTableArray = (v: unknown): v is Obj[] => Array.isArray(v) && v.length > 0 && v.every(isObj);

function emitTable(obj: Obj, path: string[], out: string[], depth: number): void {
  if (depth > MAX_DEPTH) throw new Error("Data is nested too deeply.");
  const plain: [string, unknown][] = [];
  const tables: [string, Obj][] = [];
  const arrays: [string, Obj[]][] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (isObj(v)) tables.push([k, v]);
    else if (isTableArray(v)) arrays.push([k, v]);
    else plain.push([k, v]);
  }
  for (const [k, v] of plain) out.push(`${keyText(k)} = ${inlineValue(v, [...path, k].join("."), 0)}`);
  for (const [k, v] of tables) {
    const p = [...path, k];
    if (out.length) out.push("");
    out.push(`[${p.map(keyText).join(".")}]`);
    emitTable(v, p, out, depth + 1);
  }
  for (const [k, list] of arrays) {
    const p = [...path, k];
    for (const item of list) {
      if (out.length) out.push("");
      out.push(`[[${p.map(keyText).join(".")}]]`);
      emitTable(item, p, out, depth + 1);
    }
  }
}

export function toToml(value: unknown): string {
  if (!isObj(value)) throw new Error("TOML needs an object at the top level, not a list or a single value.");
  const out: string[] = [];
  emitTable(value, [], out, 0);
  return out.join("\n") + "\n";
}
