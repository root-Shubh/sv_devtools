// A small YAML reader and writer. No dependency, no VS Code imports.
//
// Supported: comments, block maps and sequences (including sequences of maps and a sequence at the same
// indent as its key), plain, single quoted and double quoted scalars, null, booleans and numbers,
// flow sequences and maps (on one or several lines), literal (|) and folded (>) block scalars with
// chomping indicators, and one document with an optional leading "---".
// Not supported (a clear error is raised): anchors, aliases, tags, complex "? " keys, directives,
// several documents in one input, multi-line quoted scalars and tab indentation.

export class YamlError extends Error {
  constructor(
    message: string,
    public line: number
  ) {
    super(`YAML line ${line}: ${message}`);
  }
}

const MAX_DEPTH = 100;

type Value = unknown;

// Cuts a trailing comment: a # that starts the text or follows a space, outside quotes.
function stripComment(s: string): string {
  let quote = "";
  let prev = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === "\\") {
        i++;
        continue;
      }
      if (ch === quote) {
        if (quote === "'" && s[i + 1] === "'") i++;
        else quote = "";
      }
    } else if ((ch === '"' || ch === "'") && (prev === "" || /[\s:[{,-]/.test(prev))) {
      quote = ch;
    } else if (ch === "#" && (i === 0 || /\s/.test(s[i - 1]))) {
      return s.slice(0, i).replace(/\s+$/, "");
    }
    if (!/\s/.test(ch)) prev = ch;
    else if (prev !== "") prev = " ";
  }
  return s.replace(/\s+$/, "");
}

function unescapeDouble(body: string, line: number): string {
  let out = "";
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const n = body[++i];
    const simple: Record<string, string> = {
      n: "\n",
      t: "\t",
      r: "\r",
      "0": "\0",
      '"': '"',
      "\\": "\\",
      "/": "/",
      b: "\b",
      f: "\f",
      a: "\x07",
      e: "\x1b",
      " ": " ",
      N: "\u0085",
      _: "\u00a0"
    };
    if (n in simple) out += simple[n];
    else if (n === "x" || n === "u" || n === "U") {
      const len = n === "x" ? 2 : n === "u" ? 4 : 8;
      const hex = body.slice(i + 1, i + 1 + len);
      if (!new RegExp(`^[0-9a-fA-F]{${len}}$`).test(hex)) throw new YamlError("bad escape sequence", line);
      out += String.fromCodePoint(parseInt(hex, 16));
      i += len;
    } else throw new YamlError(`unknown escape \\${n ?? ""}`, line);
  }
  return out;
}

function resolvePlain(s: string): Value {
  if (s === "" || s === "~" || /^(null|Null|NULL)$/.test(s)) return null;
  if (/^(true|True|TRUE)$/.test(s)) return true;
  if (/^(false|False|FALSE)$/.test(s)) return false;
  if (/^[-+]?\d+$/.test(s)) {
    const n = Number(s);
    return Number.isSafeInteger(n) ? n : s;
  }
  if (/^0x[0-9a-fA-F]+$/.test(s)) return Number.isSafeInteger(Number(s)) ? Number(s) : s;
  if (/^0o[0-7]+$/.test(s)) return parseInt(s.slice(2), 8);
  if (/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(s)) return Number(s);
  return s;
}

function rejectIndicators(s: string, line: number): void {
  if (/^&\S/.test(s)) throw new YamlError("anchors (&) are not supported", line);
  if (/^\*\S/.test(s)) throw new YamlError("aliases (*) are not supported", line);
  if (/^!/.test(s)) throw new YamlError("tags (!) are not supported", line);
}

// Reads a flow collection or a quoted or plain scalar from `s` starting at `at`.
class Flow {
  i = 0;
  constructor(
    private s: string,
    private line: number
  ) {}
  private ws(): void {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }
  done(): boolean {
    this.ws();
    return this.i >= this.s.length;
  }
  value(depth = 0): Value {
    if (depth > MAX_DEPTH) throw new YamlError("nesting is too deep", this.line);
    this.ws();
    const ch = this.s[this.i];
    if (ch === "[") return this.seq(depth);
    if (ch === "{") return this.map(depth);
    if (ch === '"' || ch === "'") return this.quoted();
    return this.plain(false);
  }
  private quoted(): string {
    const q = this.s[this.i++];
    let body = "";
    for (; this.i < this.s.length; this.i++) {
      const ch = this.s[this.i];
      if (q === '"' && ch === "\\") {
        body += ch + (this.s[++this.i] ?? "");
      } else if (ch === q) {
        if (q === "'" && this.s[this.i + 1] === "'") {
          body += "'";
          this.i++;
        } else {
          this.i++;
          return q === '"' ? unescapeDouble(body, this.line) : body;
        }
      } else body += ch;
    }
    throw new YamlError("unterminated quoted string (multi-line quoted scalars are not supported)", this.line);
  }
  private plain(isKey: boolean): Value {
    const start = this.i;
    while (this.i < this.s.length) {
      const ch = this.s[this.i];
      if (ch === "," || ch === "]" || ch === "}") break;
      if (ch === ":" && (isKey || /\s|[,\]}]|$/.test(this.s[this.i + 1] ?? ""))) {
        if (isKey) break;
      }
      this.i++;
    }
    const text = this.s.slice(start, this.i).trim();
    if (!isKey) rejectIndicators(text, this.line);
    return isKey ? text : resolvePlain(text);
  }
  private seq(depth: number): Value[] {
    this.i++;
    const out: Value[] = [];
    for (;;) {
      this.ws();
      if (this.s[this.i] === "]") {
        this.i++;
        return out;
      }
      if (this.i >= this.s.length) throw new YamlError("missing ] to close a list", this.line);
      out.push(this.value(depth + 1));
      this.ws();
      if (this.s[this.i] === ",") this.i++;
      else if (this.i >= this.s.length) throw new YamlError("missing ] to close a list", this.line);
      else if (this.s[this.i] !== "]") throw new YamlError("expected , or ] in a list", this.line);
    }
  }
  private map(depth: number): Record<string, Value> {
    this.i++;
    const out: Record<string, Value> = {};
    for (;;) {
      this.ws();
      if (this.s[this.i] === "}") {
        this.i++;
        return out;
      }
      if (this.i >= this.s.length) throw new YamlError("missing } to close a map", this.line);
      const ch = this.s[this.i];
      const key = ch === '"' || ch === "'" ? this.quoted() : (this.plain(true) as string);
      this.ws();
      let val: Value = null;
      if (this.s[this.i] === ":") {
        this.i++;
        this.ws();
        if (this.s[this.i] !== "," && this.s[this.i] !== "}") val = this.value(depth + 1);
      }
      if (Object.prototype.hasOwnProperty.call(out, key)) throw new YamlError(`duplicate key "${key}"`, this.line);
      out[key] = val;
      this.ws();
      if (this.s[this.i] === ",") this.i++;
      else if (this.i >= this.s.length) throw new YamlError("missing } to close a map", this.line);
      else if (this.s[this.i] !== "}") throw new YamlError("expected , or } in a map", this.line);
    }
  }
}

function brackets(s: string): number {
  let depth = 0;
  let quote = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") depth--;
  }
  return depth;
}

// Splits "key: rest" for a block map line. Returns undefined when the text is not a map entry.
function splitKey(content: string): { key: string; rest: string } | undefined {
  const c = content[0];
  if (c === "[" || c === "{" || c === "|" || c === ">") return undefined;
  if (c === '"' || c === "'") {
    const f = new Flow(content, 0);
    let key: string;
    try {
      key = f.value() as string;
    } catch {
      return undefined;
    }
    const after = content.slice(f.i).replace(/^\s+/, "");
    if (after[0] !== ":" || (after.length > 1 && !/\s/.test(after[1]))) return undefined;
    return { key, rest: after.slice(1).trim() };
  }
  for (let i = 0; i < content.length; i++) {
    if (content[i] === ":" && (i + 1 === content.length || /\s/.test(content[i + 1]))) {
      return { key: content.slice(0, i).trim(), rest: content.slice(i + 1).trim() };
    }
  }
  return undefined;
}

export function parseYaml(text: string): Value {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  let pos = 0;

  const info = (idx: number): { indent: number; content: string; no: number } | undefined => {
    const raw = lines[idx];
    if (raw === undefined) return undefined;
    if (/^\t/.test(raw) && raw.trim() !== "" && !raw.trim().startsWith("#"))
      throw new YamlError("tabs cannot be used for indentation", idx + 1);
    const content = stripComment(raw.trim() === "" ? "" : raw.replace(/^ +/, ""));
    if (content === "") return undefined;
    return { indent: raw.length - raw.replace(/^ +/, "").length, content, no: idx + 1 };
  };
  const peek = (): { indent: number; content: string; no: number } | undefined => {
    while (pos < lines.length) {
      const l = info(pos);
      if (l) return l;
      pos++;
    }
    return undefined;
  };

  // Header like "|", ">-", "|+2". Reads the indented lines that follow.
  const blockScalar = (header: string, parentIndent: number, no: number): string => {
    const m = /^([|>])([-+]?)(\d?)([-+]?)$/.exec(header);
    if (!m) throw new YamlError(`unsupported block scalar header "${header}"`, no);
    const chomp = m[2] || m[4];
    pos++;
    let blockIndent = m[3] ? parentIndent + Number(m[3]) : -1;
    const body: string[] = [];
    while (pos < lines.length) {
      const raw = lines[pos];
      if (raw.trim() === "") {
        body.push("");
        pos++;
        continue;
      }
      const ind = raw.length - raw.replace(/^ +/, "").length;
      if (blockIndent < 0) blockIndent = ind;
      if (ind < blockIndent || ind <= parentIndent) break;
      body.push(raw.slice(blockIndent));
      pos++;
    }
    let trailing = 0;
    while (body.length && body[body.length - 1] === "") {
      body.pop();
      trailing++;
    }
    let out: string;
    if (m[1] === "|") out = body.join("\n");
    else {
      // Folded: single newlines between ordinary lines become spaces; blank lines stay newlines.
      out = "";
      for (let i = 0; i < body.length; i++) {
        const cur = body[i];
        if (i > 0) {
          const prev = body[i - 1];
          if (cur === "") out += "\n";
          else if (prev === "") out += /^\s/.test(cur) ? "" : "";
          else out += /^\s/.test(cur) || /^\s/.test(prev) ? "\n" : " ";
        }
        out += cur;
      }
    }
    if (body.length === 0) return chomp === "+" ? "\n".repeat(trailing) : "";
    if (chomp === "-") return out;
    if (chomp === "+") return out + "\n".repeat(trailing + 1);
    return out + "\n";
  };

  // A value written after "key:" or "- " on the same line.
  const inline = (rest: string, parentIndent: number, no: number): Value => {
    rejectIndicators(rest, no);
    if (/^[|>]/.test(rest)) return blockScalar(rest, parentIndent, no);
    pos++;
    let s = rest;
    if (s[0] === "[" || s[0] === "{") {
      while (brackets(s) > 0 && pos < lines.length) {
        s += " " + stripComment(lines[pos].trim());
        pos++;
      }
      const f = new Flow(s, no);
      const v = f.value();
      if (!f.done()) throw new YamlError("unexpected text after the closing bracket", no);
      return v;
    }
    if (s[0] === '"' || s[0] === "'") {
      const f = new Flow(s, no);
      const v = f.value();
      if (!f.done()) throw new YamlError("unexpected text after the quoted string", no);
      return v;
    }
    // A plain scalar may continue on more indented lines.
    let out = s;
    for (;;) {
      const next = info(pos);
      if (!next || next.indent <= parentIndent || splitKey(next.content) || next.content.startsWith("- ")) break;
      out += " " + next.content;
      pos++;
    }
    return resolvePlain(out);
  };

  const node = (indent: number, depth: number): Value => {
    if (depth > MAX_DEPTH) throw new YamlError("nesting is too deep", pos + 1);
    const l = peek();
    if (!l) return null;
    if (l.content === "-" || l.content.startsWith("- ")) return seq(l.indent, depth);
    if (splitKey(l.content)) return map(l.indent, depth);
    return inline(l.content, indent - 1, l.no);
  };

  const nested = (parentIndent: number, depth: number, allowSameIndentSeq: boolean): Value => {
    const next = peek();
    if (!next) return null;
    if (next.indent > parentIndent) return node(next.indent, depth + 1);
    if (allowSameIndentSeq && next.indent === parentIndent && (next.content === "-" || next.content.startsWith("- ")))
      return seq(parentIndent, depth + 1);
    return null;
  };

  const map = (indent: number, depth: number): Record<string, Value> => {
    const out: Record<string, Value> = {};
    for (;;) {
      const l = peek();
      if (!l || l.indent < indent) return out;
      if (l.indent > indent) throw new YamlError("unexpected indentation", l.no);
      if (l.content === "-" || l.content.startsWith("- ")) return out;
      if (l.content === "---" || l.content === "...") throw new YamlError("several documents are not supported", l.no);
      if (l.content.startsWith("? ")) throw new YamlError("complex keys (?) are not supported", l.no);
      const kv = splitKey(l.content);
      if (!kv) throw new YamlError(`expected "key: value" but found "${l.content.slice(0, 30)}"`, l.no);
      rejectIndicators(kv.key, l.no);
      if (Object.prototype.hasOwnProperty.call(out, kv.key)) throw new YamlError(`duplicate key "${kv.key}"`, l.no);
      let value: Value;
      if (kv.rest === "") {
        pos++;
        value = nested(indent, depth, true);
      } else value = inline(kv.rest, indent, l.no);
      out[kv.key] = value;
    }
  };

  const seq = (indent: number, depth: number): Value[] => {
    const out: Value[] = [];
    for (;;) {
      const l = peek();
      if (!l || l.indent < indent) return out;
      if (l.indent > indent) throw new YamlError("unexpected indentation", l.no);
      if (!(l.content === "-" || l.content.startsWith("- "))) return out;
      const rest = l.content.slice(1).replace(/^\s+/, "");
      if (rest === "") {
        pos++;
        out.push(nested(indent, depth, false));
        continue;
      }
      const offset = l.content.length - rest.length;
      if (rest === "-" || rest.startsWith("- ") || splitKey(rest)) {
        // "- key: value" and "- - item": treat the text after the dash as a line indented past it.
        lines[pos] = " ".repeat(l.indent + offset) + rest;
        out.push(node(l.indent + offset, depth + 1));
      } else out.push(inline(rest, indent, l.no));
    }
  };

  const first = peek();
  if (!first) return null;
  if (first.content.startsWith("%")) throw new YamlError("directives are not supported", first.no);
  if (first.content === "---") pos++;
  else if (first.content.startsWith("--- ")) {
    lines[pos] = first.content.slice(4);
  }
  const start = peek();
  if (!start) return null;
  const result = node(start.indent, 0);
  const tail = peek();
  if (tail) {
    if (tail.content === "---" || tail.content === "...") {
      if (tail.content === "...") {
        pos++;
        if (!peek()) return result;
      }
      throw new YamlError("several documents are not supported", tail.no);
    }
    throw new YamlError("unexpected content (check the indentation)", tail.no);
  }
  return result;
}

// ---- Writer ----

const SAFE_PLAIN = /^[A-Za-z_][A-Za-z0-9_ ./@()+-]*$/;

function scalarText(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean" || typeof v === "number") return String(v);
  const s = String(v);
  const plainOk =
    SAFE_PLAIN.test(s) &&
    !/\s$/.test(s) &&
    !/ #/.test(s) &&
    !/^(null|true|false|yes|no|on|off|y|n|~)$/i.test(s) &&
    !/^[-+]?(\d|\.\d)/.test(s);
  return plainOk ? s : JSON.stringify(s);
}

const keyText = (k: string): string =>
  /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(k) && !/^(null|true|false|yes|no|on|off|y|n)$/i.test(k) ? k : JSON.stringify(k);

function renderBlockString(s: string, pad: string): string[] | undefined {
  // eslint-disable-next-line no-control-regex
  if (!s.includes("\n") || /[\r\0\x01-\x08\x0b\x0c\x0e-\x1f]/.test(s) || /^\s/.test(s)) return undefined;
  const trailing = s.length - s.replace(/\n+$/, "").length;
  const head = trailing === 0 ? "|-" : trailing === 1 ? "|" : "|+";
  const body = (trailing === 0 ? s : s.slice(0, -1)).split("\n");
  return [head, ...body.map((l) => (l === "" ? "" : pad + l))];
}

const isBlock = (v: unknown): boolean =>
  v !== null && typeof v === "object" && (Array.isArray(v) ? v.length > 0 : Object.keys(v).length > 0);

function render(v: unknown, indent: number, step: number, depth: number): string[] {
  if (depth > MAX_DEPTH) throw new Error("Data is nested too deeply.");
  const pad = " ".repeat(indent);
  if (Array.isArray(v)) {
    if (v.length === 0) return [pad + "[]"];
    const out: string[] = [];
    for (const item of v) {
      if (isBlock(item)) {
        // The dash is two wide, so the nested block is written two columns in and pulled up next to it.
        const sub = render(item, indent + 2, step, depth + 1);
        out.push(pad + "- " + sub[0].trimStart(), ...sub.slice(1));
      } else if (typeof item === "string") {
        const block = renderBlockString(item, " ".repeat(indent + 2));
        if (block) out.push(pad + "- " + block[0], ...block.slice(1));
        else out.push(pad + "- " + scalarText(item));
      } else if (Array.isArray(item)) out.push(pad + "- []");
      else if (item !== null && typeof item === "object") out.push(pad + "- {}");
      else out.push(pad + "- " + scalarText(item));
    }
    return out;
  }
  if (v !== null && typeof v === "object") {
    const entries = Object.entries(v as Record<string, unknown>);
    if (entries.length === 0) return [pad + "{}"];
    const out: string[] = [];
    for (const [k, val] of entries) {
      const key = pad + keyText(k) + ":";
      if (isBlock(val)) out.push(key, ...render(val, indent + step, step, depth + 1));
      else if (Array.isArray(val)) out.push(key + " []");
      else if (val !== null && typeof val === "object") out.push(key + " {}");
      else if (typeof val === "string") {
        const block = renderBlockString(val, " ".repeat(indent + step));
        if (block) out.push(key + " " + block[0], ...block.slice(1));
        else out.push(key + " " + scalarText(val));
      } else out.push(key + " " + scalarText(val));
    }
    return out;
  }
  return [pad + scalarText(v)];
}

export function toYaml(value: unknown, step = 2): string {
  return render(value, 0, step, 0).join("\n") + "\n";
}
