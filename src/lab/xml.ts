// XML reader and writer for the data converter. No dependency, no VS Code imports.
//
// Mapping to JSON: an element with only text becomes a string; attributes become keys that start with
// "@"; text next to attributes or child elements becomes "#text"; repeated child names become an array
// (grouped under the first appearance of the name); the document element is the single top-level key.
// Comments, processing instructions and the DOCTYPE are skipped. Custom entities are not expanded.

export class XmlError extends Error {
  constructor(message: string, line: number, column: number) {
    super(`XML line ${line}, column ${column}: ${message}`);
  }
}

const MAX_DEPTH = 200;

interface El {
  name: string;
  attrs: [string, string][];
  kids: El[];
  text: string[];
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

export function parseXml(src: string): unknown {
  const s = src.replace(/^\uFEFF/, "");
  let i = 0;

  const fail = (m: string, at = i): never => {
    const before = s.slice(0, at);
    const line = (before.match(/\n/g) ?? []).length + 1;
    throw new XmlError(m, line, at - before.lastIndexOf("\n"));
  };
  const decode = (t: string, at: number): string =>
    t.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z][\w.-]*);/g, (_m, e: string) => {
      if (e[0] === "#") {
        const cp = e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (!(cp >= 0 && cp <= 0x10ffff)) return fail("bad character reference &" + e + ";", at);
        return String.fromCodePoint(cp);
      }
      if (e in ENTITIES) return ENTITIES[e];
      return fail(`unknown entity &${e}; (custom entities are not supported)`, at);
    });
  const skipWs = (): void => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  const skipMisc = (): void => {
    for (;;) {
      skipWs();
      if (s.startsWith("<?", i)) {
        const e = s.indexOf("?>", i);
        if (e < 0) fail("unterminated processing instruction");
        i = e + 2;
      } else if (s.startsWith("<!--", i)) {
        const e = s.indexOf("-->", i);
        if (e < 0) fail("unterminated comment");
        i = e + 3;
      } else if (s.startsWith("<!DOCTYPE", i)) {
        let depth = 0;
        for (; i < s.length; i++) {
          if (s[i] === "[") depth++;
          else if (s[i] === "]") depth--;
          else if (s[i] === ">" && depth <= 0) break;
        }
        if (i >= s.length) fail("unterminated DOCTYPE");
        i++;
      } else return;
    }
  };
  const nameAt = (): string => {
    const m = /^[A-Za-z_:][\w:.-]*/.exec(s.slice(i, i + 256));
    if (!m) return fail("expected a name");
    i += m[0].length;
    return m[0];
  };

  skipMisc();
  if (s[i] !== "<") fail("no root element found");
  const stack: El[] = [];
  let root: El | undefined;
  while (i < s.length) {
    if (stack.length === 0 && root) {
      skipMisc();
      if (i < s.length) fail("unexpected content after the root element");
      break;
    }
    const top = stack[stack.length - 1];
    if (s[i] !== "<") {
      const end = s.indexOf("<", i);
      const stop = end < 0 ? s.length : end;
      if (!top) fail("text outside the root element");
      top.text.push(decode(s.slice(i, stop), i));
      i = stop;
      continue;
    }
    if (s.startsWith("<!--", i)) {
      const e = s.indexOf("-->", i);
      if (e < 0) fail("unterminated comment");
      i = e + 3;
    } else if (s.startsWith("<![CDATA[", i)) {
      const e = s.indexOf("]]>", i);
      if (e < 0) fail("unterminated CDATA section");
      if (!top) fail("CDATA outside the root element");
      top.text.push(s.slice(i + 9, e));
      i = e + 3;
    } else if (s.startsWith("<?", i)) {
      const e = s.indexOf("?>", i);
      if (e < 0) fail("unterminated processing instruction");
      i = e + 2;
    } else if (s.startsWith("</", i)) {
      const at = i;
      i += 2;
      const name = nameAt();
      skipWs();
      if (s[i] !== ">") fail("expected > in the closing tag");
      i++;
      if (!top || top.name !== name)
        fail(top ? `</${name}> does not match <${top.name}>` : `unexpected </${name}>`, at);
      stack.pop();
    } else {
      i++;
      const el: El = { name: nameAt(), attrs: [], kids: [], text: [] };
      for (;;) {
        skipWs();
        if (s[i] === ">" || s.startsWith("/>", i)) break;
        if (i >= s.length) fail(`unterminated <${el.name}> tag`);
        const an = nameAt();
        skipWs();
        if (s[i] !== "=") fail(`attribute "${an}" needs = and a quoted value`);
        i++;
        skipWs();
        const q = s[i];
        if (q !== '"' && q !== "'") fail(`attribute "${an}" value must be quoted`);
        const e = s.indexOf(q, i + 1);
        if (e < 0) fail("unterminated attribute value");
        if (el.attrs.some(([k]) => k === an)) fail(`duplicate attribute "${an}"`);
        el.attrs.push([an, decode(s.slice(i + 1, e), i)]);
        i = e + 1;
      }
      if (top) top.kids.push(el);
      else root = el;
      if (s[i] === ">") {
        i++;
        if (stack.length >= MAX_DEPTH) fail("elements are nested too deeply");
        stack.push(el);
      } else i += 2;
    }
  }
  if (stack.length) fail(`<${stack[stack.length - 1].name}> is never closed`, s.length);
  if (!root) return fail("no root element found");
  return { [root.name]: elementValue(root) };
}

function elementValue(el: El): unknown {
  const joined = el.text.join("");
  if (el.attrs.length === 0 && el.kids.length === 0) return joined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of el.attrs) out["@" + k] = v;
  const groups = new Map<string, unknown[]>();
  for (const kid of el.kids) {
    const list = groups.get(kid.name) ?? [];
    list.push(elementValue(kid));
    groups.set(kid.name, list);
  }
  for (const [name, list] of groups) out[name] = list.length === 1 ? list[0] : list;
  const text = el.kids.length ? joined.trim() : joined;
  if (text !== "") out["#text"] = text;
  return out;
}

// ---- Writer ----

const escText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s: string): string => escText(s).replace(/"/g, "&quot;").replace(/\n/g, "&#10;");
const NAME = /^[A-Za-z_][\w.-]*(:[A-Za-z_][\w.-]*)?$/;

function checkName(name: string): string {
  if (!NAME.test(name) || /^xml/i.test(name)) throw new Error(`"${name}" cannot be used as an XML element name.`);
  return name;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

function writeElement(name: string, v: unknown, pad: string, step: string, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH) throw new Error("Data is nested too deeply.");
  if (Array.isArray(v)) {
    for (const item of v) writeElement(name, item, pad, step, depth + 1, out);
    return;
  }
  checkName(name);
  if (!isObj(v)) {
    out.push(
      v === null || v === undefined || v === "" ? `${pad}<${name}/>` : `${pad}<${name}>${escText(text(v))}</${name}>`
    );
    return;
  }
  let attrs = "";
  let body = "";
  const kids: [string, unknown][] = [];
  for (const [k, val] of Object.entries(v)) {
    if (k.startsWith("@")) {
      if (isObj(val) || Array.isArray(val)) throw new Error(`Attribute "${k}" must be a simple value.`);
      attrs += ` ${checkName(k.slice(1))}="${escAttr(text(val))}"`;
    } else if (k === "#text") body = escText(text(val));
    else kids.push([k, val]);
  }
  if (kids.length === 0) {
    out.push(body === "" ? `${pad}<${name}${attrs}/>` : `${pad}<${name}${attrs}>${body}</${name}>`);
    return;
  }
  out.push(`${pad}<${name}${attrs}>`);
  if (body !== "") out.push(pad + step + body);
  for (const [k, val] of kids) writeElement(k, val, pad + step, step, depth + 1, out);
  out.push(`${pad}</${name}>`);
}

export function toXml(value: unknown, indent = 2): string {
  const step = " ".repeat(indent);
  const out: string[] = ['<?xml version="1.0" encoding="UTF-8"?>'];
  if (isObj(value) && Object.keys(value).length === 1 && !Array.isArray(Object.values(value)[0])) {
    const [name, v] = Object.entries(value)[0];
    if (!name.startsWith("@") && name !== "#text") {
      writeElement(name, v, "", step, 0, out);
      return out.join("\n") + "\n";
    }
  }
  const wrapped = Array.isArray(value) ? { item: value } : value;
  writeElement("root", isObj(wrapped) ? wrapped : value, "", step, 0, out);
  return out.join("\n") + "\n";
}
