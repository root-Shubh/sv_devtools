// JSON to types for many languages. Pure functions, no VS Code imports.
//
// A JSON sample is first turned into a small model (declared objects, enums and a root type). Array
// elements are merged into one shape: a key missing from some elements becomes optional, a null
// makes the type nullable, an integer next to a decimal becomes a decimal. Strings are inspected for
// date, date-time and UUID formats, and a small set of repeated values becomes an enum.

import { jsonToTypeScript } from "../tools/json/toTs";

export type Target =
  | "typescript"
  | "go"
  | "rust"
  | "python-dataclass"
  | "python-typeddict"
  | "csharp"
  | "kotlin"
  | "swift"
  | "zod"
  | "jsonschema";

export const TARGETS: { value: Target; label: string }[] = [
  { value: "typescript", label: "TypeScript" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust (serde)" },
  { value: "python-dataclass", label: "Python dataclass" },
  { value: "python-typeddict", label: "Python TypedDict" },
  { value: "csharp", label: "C#" },
  { value: "kotlin", label: "Kotlin" },
  { value: "swift", label: "Swift Codable" },
  { value: "zod", label: "Zod" },
  { value: "jsonschema", label: "JSON Schema" }
];

export const MAX_DEPTH = 60;

// ---- Inference ----

type StrFmt = "date" | "datetime" | "uuid";

interface Shape {
  kind: "null" | "bool" | "int" | "float" | "string" | "array" | "object" | "any";
  nullable?: boolean;
  fmt?: StrFmt | "mixed";
  values?: Map<string, number>; // string kinds: value -> times seen
  strCount?: number;
  item?: Shape;
  n?: number; // objects: how many were merged
  fields?: Map<string, { shape: Shape; present: number }>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?([Zz]|[+-]\d{2}:?\d{2})?$/;
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function shapeOf(v: unknown, depth: number): Shape {
  if (depth > MAX_DEPTH) throw new Error("The JSON is nested too deeply.");
  if (v === null) return { kind: "null" };
  if (typeof v === "boolean") return { kind: "bool" };
  if (typeof v === "number") return { kind: Number.isInteger(v) ? "int" : "float" };
  if (typeof v === "string") {
    const fmt: StrFmt | undefined = UUID.test(v)
      ? "uuid"
      : DATE.test(v)
        ? "date"
        : DATETIME.test(v)
          ? "datetime"
          : undefined;
    return { kind: "string", fmt, values: new Map([[v, 1]]), strCount: 1 };
  }
  if (Array.isArray(v)) {
    let item: Shape | undefined;
    for (const x of v) {
      const s = shapeOf(x, depth + 1);
      item = item ? merge(item, s) : s;
    }
    return { kind: "array", item };
  }
  if (isObj(v)) {
    const fields = new Map<string, { shape: Shape; present: number }>();
    for (const [k, x] of Object.entries(v)) fields.set(k, { shape: shapeOf(x, depth + 1), present: 1 });
    return { kind: "object", n: 1, fields };
  }
  return { kind: "any" };
}

function merge(a: Shape, b: Shape): Shape {
  if (a.kind === "null" && b.kind === "null") return a;
  if (a.kind === "null") return { ...b, nullable: true };
  if (b.kind === "null") return { ...a, nullable: true };
  const nullable = a.nullable || b.nullable || undefined;
  if (a.kind === "any" || b.kind === "any") return { kind: "any", nullable };
  if (a.kind !== b.kind) {
    if ((a.kind === "int" && b.kind === "float") || (a.kind === "float" && b.kind === "int"))
      return { kind: "float", nullable };
    return { kind: "any", nullable };
  }
  if (a.kind === "string") {
    const values = new Map(a.values);
    for (const [k, c] of b.values ?? []) values.set(k, (values.get(k) ?? 0) + c);
    const fmt = a.fmt === b.fmt ? a.fmt : "mixed";
    return { kind: "string", nullable, fmt, values, strCount: (a.strCount ?? 0) + (b.strCount ?? 0) };
  }
  if (a.kind === "array") {
    const item = a.item && b.item ? merge(a.item, b.item) : (a.item ?? b.item);
    return { kind: "array", nullable, item };
  }
  if (a.kind === "object") {
    const fields = new Map<string, { shape: Shape; present: number }>();
    for (const [k, f] of a.fields ?? []) fields.set(k, { shape: f.shape, present: f.present });
    for (const [k, f] of b.fields ?? []) {
      const have = fields.get(k);
      fields.set(
        k,
        have
          ? { shape: merge(have.shape, f.shape), present: have.present + f.present }
          : { shape: f.shape, present: f.present }
      );
    }
    return { kind: "object", nullable, n: (a.n ?? 0) + (b.n ?? 0), fields };
  }
  return { kind: a.kind, nullable };
}

// ---- Model ----

export type Prim = "string" | "int" | "float" | "bool" | "any" | "date" | "datetime" | "uuid";
export type TypeRef =
  { t: "prim"; p: Prim } | { t: "ref"; name: string } | { t: "array"; of: TypeRef } | { t: "nullable"; of: TypeRef };

export interface FieldDecl {
  key: string;
  type: TypeRef;
  optional: boolean;
}
export type Decl =
  { kind: "object"; name: string; fields: FieldDecl[] } | { kind: "enum"; name: string; values: string[] };

export interface Model {
  decls: Decl[]; // children before parents
  root: TypeRef;
  rootName: string;
}

const words = (s: string): string[] =>
  s
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1);
export function pascalCase(s: string): string {
  const out = words(s)
    .map((w) => (w === w.toUpperCase() && w.length > 1 ? cap(w.toLowerCase()) : cap(w)))
    .join("");
  return /^[A-Za-z]/.test(out) ? out : "T" + out;
}
export function camelCase(s: string): string {
  const w = words(s);
  if (w.length === 0) return "value";
  const out =
    w[0].toLowerCase() +
    w
      .slice(1)
      .map((x) => cap(x.toLowerCase()))
      .join("");
  return /^[A-Za-z_]/.test(out) ? out : "_" + out;
}
export function snakeCase(s: string): string {
  const out =
    words(s)
      .map((w) => w.toLowerCase())
      .join("_") || "value";
  return /^[A-Za-z_]/.test(out) ? out : "_" + out;
}
const singular = (s: string): string =>
  /ies$/i.test(s) && s.length > 3
    ? s.slice(0, -3) + "y"
    : /s$/i.test(s) && !/ss$/i.test(s) && s.length > 1
      ? s.slice(0, -1)
      : s + "Item";

function isEnumLike(s: Shape): boolean {
  if (s.kind !== "string" || s.fmt) return false;
  const vals = [...(s.values?.keys() ?? [])];
  const n = s.strCount ?? 0;
  return (
    vals.length >= 2 &&
    vals.length <= 6 &&
    n >= vals.length * 2 &&
    n >= 6 &&
    vals.every((v) => /^[A-Za-z_][\w -]{0,24}$/.test(v))
  );
}

export function buildModel(json: unknown, rootName = "Root"): Model {
  const decls: Decl[] = [];
  const used = new Map<string, number>();
  const unique = (base: string): string => {
    const n = used.get(base) ?? 0;
    used.set(base, n + 1);
    return n === 0 ? base : `${base}${n + 1}`;
  };
  const prim = (s: Shape): Prim =>
    s.kind === "bool"
      ? "bool"
      : s.kind === "int"
        ? "int"
        : s.kind === "float"
          ? "float"
          : s.kind === "string"
            ? s.fmt && s.fmt !== "mixed"
              ? s.fmt
              : "string"
            : "any";
  const ref = (s: Shape, hint: string): TypeRef => {
    let r: TypeRef;
    if (s.kind === "object") {
      const name = unique(pascalCase(hint));
      const fields: FieldDecl[] = [];
      for (const [key, f] of s.fields ?? []) {
        fields.push({ key, type: ref(f.shape, key), optional: f.present < (s.n ?? 1) });
      }
      decls.push({ kind: "object", name, fields });
      r = { t: "ref", name };
    } else if (s.kind === "array") {
      r = { t: "array", of: s.item ? ref(s.item, singular(hint)) : { t: "prim", p: "any" } };
    } else if (isEnumLike(s)) {
      const name = unique(pascalCase(hint));
      decls.push({ kind: "enum", name, values: [...(s.values?.keys() ?? [])] });
      r = { t: "ref", name };
    } else r = { t: "prim", p: prim(s) };
    return s.nullable || s.kind === "null" ? { t: "nullable", of: r } : r;
  };
  const shape = shapeOf(json, 0);
  const root = ref(shape, rootName);
  return { decls, root, rootName: pascalCase(rootName) };
}

// ---- Shared helpers ----

const stripNull = (t: TypeRef): { type: TypeRef; nullable: boolean } =>
  t.t === "nullable" ? { type: t.of, nullable: true } : { type: t, nullable: false };

const lines = (...l: (string | undefined)[]): string => l.filter((x) => x !== undefined).join("\n");

function usesPrim(m: Model, p: Prim): boolean {
  const walk = (t: TypeRef): boolean =>
    t.t === "prim" ? t.p === p : t.t === "array" || t.t === "nullable" ? walk(t.of) : false;
  return walk(m.root) || m.decls.some((d) => d.kind === "object" && d.fields.some((f) => walk(f.type)));
}
const usesArray = (m: Model): boolean => {
  const walk = (t: TypeRef): boolean => (t.t === "array" ? true : t.t === "nullable" ? walk(t.of) : false);
  return walk(m.root) || m.decls.some((d) => d.kind === "object" && d.fields.some((f) => walk(f.type)));
};
const objects = (m: Model): Extract<Decl, { kind: "object" }>[] =>
  m.decls.filter((d): d is Extract<Decl, { kind: "object" }> => d.kind === "object");
const rootFirst = (m: Model): Decl[] => m.decls.slice().reverse();
const quote = (s: string): string => JSON.stringify(s);

// ---- Go ----

const GO_KEYWORDS = new Set([
  "break",
  "default",
  "func",
  "interface",
  "select",
  "case",
  "defer",
  "go",
  "map",
  "struct",
  "chan",
  "else",
  "goto",
  "package",
  "switch",
  "const",
  "fallthrough",
  "if",
  "range",
  "type",
  "continue",
  "for",
  "import",
  "return",
  "var"
]);

const GO_INITIALISMS = new Set([
  "id",
  "url",
  "uri",
  "uuid",
  "api",
  "http",
  "https",
  "json",
  "xml",
  "html",
  "ip",
  "sql",
  "ui",
  "uid"
]);
const goName = (key: string): string =>
  words(key)
    .map((w) => (GO_INITIALISMS.has(w.toLowerCase()) ? w.toUpperCase() : cap(w)))
    .join("")
    .replace(/^(d)/, "N$1") || "Field";

function goType(t: TypeRef): string {
  switch (t.t) {
    case "prim":
      return {
        string: "string",
        int: "int64",
        float: "float64",
        bool: "bool",
        any: "any",
        date: "string",
        datetime: "time.Time",
        uuid: "string"
      }[t.p];
    case "ref":
      return t.name;
    case "array":
      return "[]" + goType(t.of);
    case "nullable": {
      const inner = goType(t.of);
      return t.of.t === "array" || inner === "any" ? inner : "*" + inner;
    }
  }
}

function genGo(m: Model): string {
  const out: string[] = ["package model", ""];
  if (usesPrim(m, "datetime")) out.push('import "time"', "");
  const parts: string[] = [];
  for (const d of rootFirst(m)) {
    if (d.kind === "enum") {
      parts.push(`// ${d.name} is one of: ${d.values.join(", ")}.\ntype ${d.name} string`);
      continue;
    }
    const rows = d.fields.map((f) => {
      const { type, nullable } = stripNull(f.type);
      let ty = goType(f.type);
      if (f.optional && !nullable && type.t !== "array" && ty !== "any") ty = "*" + ty;
      let name = goName(f.key);
      if (GO_KEYWORDS.has(name.toLowerCase()) && name === name.toLowerCase()) name += "Value";
      const tag = `\`json:"${f.key}${f.optional || nullable ? ",omitempty" : ""}"\``;
      return [name, ty, tag];
    });
    const w0 = Math.max(0, ...rows.map((r) => r[0].length));
    const w1 = Math.max(0, ...rows.map((r) => r[1].length));
    parts.push(
      `type ${d.name} struct {\n${rows.map((r) => `\t${r[0].padEnd(w0)} ${r[1].padEnd(w1)} ${r[2]}`).join("\n")}\n}`
    );
  }
  if (stripNull(m.root).type.t !== "ref") parts.unshift(`type ${m.rootName} ${goType(m.root)}`);
  return out.concat(parts.join("\n\n")).join("\n") + "\n";
}

// ---- Rust ----

const RUST_KEYWORDS = new Set([
  "as",
  "break",
  "const",
  "continue",
  "crate",
  "else",
  "enum",
  "extern",
  "false",
  "fn",
  "for",
  "if",
  "impl",
  "in",
  "let",
  "loop",
  "match",
  "mod",
  "move",
  "mut",
  "pub",
  "ref",
  "return",
  "self",
  "Self",
  "static",
  "struct",
  "super",
  "trait",
  "true",
  "type",
  "unsafe",
  "use",
  "where",
  "while",
  "async",
  "await",
  "dyn"
]);

function rustType(t: TypeRef): string {
  switch (t.t) {
    case "prim":
      return {
        string: "String",
        int: "i64",
        float: "f64",
        bool: "bool",
        any: "serde_json::Value",
        date: "chrono::NaiveDate",
        datetime: "chrono::DateTime<chrono::Utc>",
        uuid: "uuid::Uuid"
      }[t.p];
    case "ref":
      return t.name;
    case "array":
      return `Vec<${rustType(t.of)}>`;
    case "nullable":
      return `Option<${rustType(t.of)}>`;
  }
}

function genRust(m: Model): string {
  const crates: string[] = [];
  if (usesPrim(m, "date") || usesPrim(m, "datetime")) crates.push('chrono = { version = "0.4", features = ["serde"] }');
  if (usesPrim(m, "uuid")) crates.push('uuid = { version = "1", features = ["serde"] }');
  if (usesPrim(m, "any")) crates.push('serde_json = "1"');
  const parts: string[] = [];
  for (const d of rootFirst(m)) {
    if (d.kind === "enum") {
      const variants = d.values.map((v) => {
        const name = pascalCase(v);
        return `    ${name !== v ? `#[serde(rename = ${quote(v)})]\n    ` : ""}${name},`;
      });
      parts.push(
        `#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]\npub enum ${d.name} {\n${variants.join("\n")}\n}`
      );
      continue;
    }
    const fs = d.fields.map((f) => {
      let name = snakeCase(f.key);
      if (RUST_KEYWORDS.has(name)) name = "r#" + name;
      let ty = rustType(f.type);
      const attrs: string[] = [];
      if (f.optional) {
        if (f.type.t !== "nullable") ty = `Option<${ty}>`;
        attrs.push('default, skip_serializing_if = "Option::is_none"');
      }
      if (snakeCase(f.key) !== f.key) attrs.push(`rename = ${quote(f.key)}`);
      return (attrs.length ? `    #[serde(${attrs.join(", ")})]\n` : "") + `    pub ${name}: ${ty},`;
    });
    parts.push(`#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${d.name} {\n${fs.join("\n")}\n}`);
  }
  if (stripNull(m.root).type.t !== "ref" || m.root.t === "array")
    parts.unshift(`pub type ${m.rootName} = ${rustType(m.root)};`);
  return (
    lines(
      crates.length
        ? '// Cargo.toml: serde = { version = "1", features = ["derive"] }\n' +
            crates.map((c) => "// " + c).join("\n") +
            "\n"
        : undefined,
      "use serde::{Deserialize, Serialize};",
      "",
      parts.join("\n\n")
    ) + "\n"
  );
}

// ---- Python ----

const PY_KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield"
]);
const pyIdent = (k: string): boolean => /^[A-Za-z_]\w*$/.test(k) && !PY_KEYWORDS.has(k);

function pyType(t: TypeRef, enums: Map<string, string[]>): string {
  switch (t.t) {
    case "prim":
      return {
        string: "str",
        int: "int",
        float: "float",
        bool: "bool",
        any: "Any",
        date: "datetime.date",
        datetime: "datetime.datetime",
        uuid: "uuid.UUID"
      }[t.p];
    case "ref": {
      const e = enums.get(t.name);
      return e ? `Literal[${e.map(quote).join(", ")}]` : t.name;
    }
    case "array":
      return `list[${pyType(t.of, enums)}]`;
    case "nullable":
      return `${pyType(t.of, enums)} | None`;
  }
}

function genPython(m: Model, typed: boolean): string {
  const enums = new Map(
    m.decls.filter((d): d is Extract<Decl, { kind: "enum" }> => d.kind === "enum").map((d) => [d.name, d.values])
  );
  const head: string[] = ["from __future__ import annotations", ""];
  if (usesPrim(m, "date") || usesPrim(m, "datetime")) head.push("import datetime");
  if (usesPrim(m, "uuid")) head.push("import uuid");
  const typing = ["Any", ...(enums.size ? ["Literal"] : [])];
  if (typed)
    head.push(
      `from typing import ${["NotRequired", "TypedDict", ...typing].sort().join(", ")}  # NotRequired needs Python 3.11 (or typing_extensions)`
    );
  else head.push("from dataclasses import dataclass, field", `from typing import ${typing.sort().join(", ")}`);
  head.push("");
  const parts: string[] = [];
  for (const d of objects(m)) {
    const ordered = typed ? d.fields : [...d.fields.filter((f) => !f.optional), ...d.fields.filter((f) => f.optional)];
    const note =
      !typed && d.fields.some((f) => snakeCase(f.key) !== f.key)
        ? "# Keys that are renamed here: " +
          d.fields
            .filter((f) => snakeCase(f.key) !== f.key)
            .map((f) => `${quote(f.key)} -> ${snakeCase(f.key)}`)
            .join(", ") +
          "\n"
        : "";
    if (typed) {
      if (d.fields.every((f) => pyIdent(f.key))) {
        const body = ordered.map(
          (f) => `    ${f.key}: ${f.optional ? `NotRequired[${pyType(f.type, enums)}]` : pyType(f.type, enums)}`
        );
        parts.push(`class ${d.name}(TypedDict):\n${body.length ? body.join("\n") : "    pass"}`);
      } else {
        const body = ordered.map(
          (f) => `    ${quote(f.key)}: ${f.optional ? `NotRequired[${pyType(f.type, enums)}]` : pyType(f.type, enums)},`
        );
        parts.push(
          `${d.name} = TypedDict(\n    ${quote(d.name)},\n    {\n${body.map((l) => "    " + l).join("\n")}\n    },\n)`
        );
      }
    } else {
      const body = ordered.map((f) => {
        let name = snakeCase(f.key);
        if (PY_KEYWORDS.has(name)) name += "_";
        const ty = pyType(f.type, enums);
        if (!f.optional) return `    ${name}: ${ty}`;
        return `    ${name}: ${ty.endsWith("| None") ? ty : ty + " | None"} = None`;
      });
      parts.push(`${note}@dataclass\nclass ${d.name}:\n${body.length ? body.join("\n") : "    pass"}`);
    }
  }
  const root = stripNull(m.root).type;
  const alias = root.t !== "ref" ? `${m.rootName} = ${pyType(m.root, enums)}` : undefined;
  return head.join("\n") + "\n" + [...parts, ...(alias ? [alias] : [])].join("\n\n\n") + "\n";
}

// ---- C# ----

function csType(t: TypeRef): string {
  switch (t.t) {
    case "prim":
      return {
        string: "string",
        int: "long",
        float: "double",
        bool: "bool",
        any: "object",
        date: "DateOnly",
        datetime: "DateTimeOffset",
        uuid: "Guid"
      }[t.p];
    case "ref":
      return t.name;
    case "array":
      return `List<${csType(t.of)}>`;
    case "nullable":
      return csType(t.of) + "?";
  }
}

function genCSharp(m: Model): string {
  const usings = ["System.Text.Json.Serialization"];
  if (usesArray(m)) usings.unshift("System.Collections.Generic");
  if (usesPrim(m, "date") || usesPrim(m, "datetime") || usesPrim(m, "uuid")) usings.unshift("System");
  const parts: string[] = [];
  for (const d of rootFirst(m)) {
    if (d.kind === "enum") {
      parts.push(`// ${d.name} is one of: ${d.values.join(", ")}.\n`.trimEnd());
      continue;
    }
    const props = d.fields.map((f) => {
      let name = pascalCase(f.key);
      if (name === d.name) name += "Value";
      let ty =
        f.type.t === "ref" && m.decls.some((x) => x.kind === "enum" && x.name === (f.type as { name: string }).name)
          ? "string"
          : csType(f.type);
      if (f.optional && !ty.endsWith("?")) ty += "?";
      const en =
        f.type.t === "ref"
          ? m.decls.find((x) => x.kind === "enum" && x.name === (f.type as { name: string }).name)
          : undefined;
      const comment = en && en.kind === "enum" ? `  // one of: ${en.values.join(", ")}` : "";
      return `    [JsonPropertyName(${quote(f.key)})]\n    public ${ty} ${name} { get; set; }${comment}`;
    });
    parts.push(`public class ${d.name}\n{\n${props.join("\n\n")}\n}`);
  }
  const root = stripNull(m.root).type;
  if (root.t !== "ref") parts.unshift(`// ${m.rootName} is ${csType(m.root)}`);
  return usings.map((u) => `using ${u};`).join("\n") + "\n\n" + parts.join("\n\n") + "\n";
}

// ---- Kotlin ----

const KT_KEYWORDS = new Set([
  "as",
  "break",
  "class",
  "continue",
  "do",
  "else",
  "false",
  "for",
  "fun",
  "if",
  "in",
  "interface",
  "is",
  "null",
  "object",
  "package",
  "return",
  "super",
  "this",
  "throw",
  "true",
  "try",
  "typealias",
  "typeof",
  "val",
  "var",
  "when",
  "while"
]);

function ktType(t: TypeRef): string {
  switch (t.t) {
    case "prim":
      return {
        string: "String",
        int: "Long",
        float: "Double",
        bool: "Boolean",
        any: "JsonElement",
        date: "String",
        datetime: "String",
        uuid: "String"
      }[t.p];
    case "ref":
      return t.name;
    case "array":
      return `List<${ktType(t.of)}>`;
    case "nullable":
      return ktType(t.of) + "?";
  }
}

function genKotlin(m: Model): string {
  const imports = ["kotlinx.serialization.SerialName", "kotlinx.serialization.Serializable"];
  if (usesPrim(m, "any")) imports.push("kotlinx.serialization.json.JsonElement");
  const parts: string[] = [];
  for (const d of rootFirst(m)) {
    if (d.kind === "enum") {
      parts.push(
        `@Serializable\nenum class ${d.name} {\n${d.values.map((v) => `    @SerialName(${quote(v)}) ${pascalCase(v)}`).join(",\n")}\n}`
      );
      continue;
    }
    const fs = [...d.fields.filter((f) => !f.optional), ...d.fields.filter((f) => f.optional)].map((f) => {
      let name = camelCase(f.key);
      if (KT_KEYWORDS.has(name)) name = "`" + name + "`";
      let ty = ktType(f.type);
      if (f.optional && !ty.endsWith("?")) ty += "?";
      const ann = camelCase(f.key) !== f.key ? `@SerialName(${quote(f.key)}) ` : "";
      const note =
        f.type.t === "prim" && (f.type.p === "date" || f.type.p === "datetime") ? `  // ISO 8601 ${f.type.p}` : "";
      return `    ${ann}val ${name}: ${ty}${f.optional || ty.endsWith("?") ? " = null" : ""},${note}`;
    });
    parts.push(`@Serializable\ndata class ${d.name}(\n${fs.join("\n")}\n)`);
  }
  const root = stripNull(m.root).type;
  if (root.t !== "ref" || m.root.t === "array") parts.unshift(`typealias ${m.rootName} = ${ktType(m.root)}`);
  return (
    imports
      .sort()
      .map((i) => `import ${i}`)
      .join("\n") +
    "\n\n" +
    parts.join("\n\n") +
    "\n"
  );
}

// ---- Swift ----

const SWIFT_KEYWORDS = new Set([
  "class",
  "struct",
  "enum",
  "func",
  "let",
  "var",
  "in",
  "is",
  "as",
  "if",
  "else",
  "for",
  "while",
  "return",
  "switch",
  "case",
  "default",
  "import",
  "protocol",
  "extension",
  "init",
  "self",
  "super",
  "true",
  "false",
  "nil",
  "operator",
  "public",
  "private",
  "internal",
  "static",
  "subscript",
  "typealias",
  "where",
  "do",
  "try",
  "throw",
  "throws",
  "repeat",
  "break",
  "continue",
  "guard",
  "defer",
  "inout",
  "Type"
]);

function swType(t: TypeRef): string {
  switch (t.t) {
    case "prim":
      return {
        string: "String",
        int: "Int",
        float: "Double",
        bool: "Bool",
        any: "AnyCodable",
        date: "String",
        datetime: "Date",
        uuid: "UUID"
      }[t.p];
    case "ref":
      return t.name;
    case "array":
      return `[${swType(t.of)}]`;
    case "nullable":
      return swType(t.of) + "?";
  }
}

function genSwift(m: Model): string {
  const parts: string[] = [];
  for (const d of rootFirst(m)) {
    if (d.kind === "enum") {
      parts.push(
        `enum ${d.name}: String, Codable {\n${d.values
          .map((v) => {
            const n = camelCase(v);
            return n === v ? `    case ${n}` : `    case ${n} = ${quote(v)}`;
          })
          .join("\n")}\n}`
      );
      continue;
    }
    const props = d.fields.map((f) => {
      let name = camelCase(f.key);
      if (SWIFT_KEYWORDS.has(name)) name = "`" + name + "`";
      let ty = swType(f.type);
      if (f.optional && !ty.endsWith("?")) ty += "?";
      return { name, key: f.key, line: `    let ${name}: ${ty}` };
    });
    const renamed = props.some((p) => p.name.replace(/`/g, "") !== p.key);
    const keys = renamed
      ? `\n\n    enum CodingKeys: String, CodingKey {\n${props
          .map((p) => {
            const bare = p.name.replace(/`/g, "");
            return bare === p.key ? `        case ${p.name}` : `        case ${p.name} = ${quote(p.key)}`;
          })
          .join("\n")}\n    }`
      : "";
    parts.push(`struct ${d.name}: Codable {\n${props.map((p) => p.line).join("\n")}${keys}\n}`);
  }
  const notes: string[] = [];
  if (usesPrim(m, "datetime")) notes.push("// Date fields need decoder.dateDecodingStrategy = .iso8601");
  if (usesPrim(m, "any"))
    notes.push("// AnyCodable is not in the standard library; use your own JSON value type or a package.");
  const root = stripNull(m.root).type;
  if (root.t !== "ref" || m.root.t === "array") parts.unshift(`typealias ${m.rootName} = ${swType(m.root)}`);
  return "import Foundation\n\n" + (notes.length ? notes.join("\n") + "\n\n" : "") + parts.join("\n\n") + "\n";
}

// ---- Zod ----

function zodType(t: TypeRef, enums: Map<string, string[]>): string {
  switch (t.t) {
    case "prim":
      return {
        string: "z.string()",
        int: "z.number().int()",
        float: "z.number()",
        bool: "z.boolean()",
        any: "z.unknown()",
        date: "z.string().date()",
        datetime: "z.string().datetime({ offset: true })",
        uuid: "z.string().uuid()"
      }[t.p];
    case "ref": {
      const e = enums.get(t.name);
      return e ? `z.enum([${e.map(quote).join(", ")}])` : t.name;
    }
    case "array":
      return `z.array(${zodType(t.of, enums)})`;
    case "nullable":
      return `${zodType(t.of, enums)}.nullable()`;
  }
}

function genZod(m: Model): string {
  const enums = new Map(
    m.decls.filter((d): d is Extract<Decl, { kind: "enum" }> => d.kind === "enum").map((d) => [d.name, d.values])
  );
  const parts: string[] = [];
  for (const d of objects(m)) {
    const fs = d.fields.map(
      (f) =>
        `  ${/^[A-Za-z_$][\w$]*$/.test(f.key) ? f.key : quote(f.key)}: ${zodType(f.type, enums)}${f.optional ? ".optional()" : ""},`
    );
    parts.push(
      `export const ${d.name} = z.object({\n${fs.join("\n")}\n});\nexport type ${d.name} = z.infer<typeof ${d.name}>;`
    );
  }
  const root = stripNull(m.root).type;
  if (root.t !== "ref" || m.root.t === "array")
    parts.push(
      `export const ${m.rootName} = ${zodType(m.root, enums)};\nexport type ${m.rootName} = z.infer<typeof ${m.rootName}>;`
    );
  return `import { z } from "zod";\n\n${parts.join("\n\n")}\n`;
}

// ---- JSON Schema 2020-12 ----

type Schema = Record<string, unknown>;

function jsPrim(p: Prim): Schema {
  switch (p) {
    case "string":
      return { type: "string" };
    case "int":
      return { type: "integer" };
    case "float":
      return { type: "number" };
    case "bool":
      return { type: "boolean" };
    case "any":
      return {};
    case "date":
      return { type: "string", format: "date" };
    case "datetime":
      return { type: "string", format: "date-time" };
    case "uuid":
      return { type: "string", format: "uuid" };
  }
}

export function buildJsonSchema(m: Model): Schema {
  const byName = new Map(m.decls.map((d) => [d.name, d]));
  const conv = (t: TypeRef): Schema => {
    switch (t.t) {
      case "prim":
        return jsPrim(t.p);
      case "array":
        return { type: "array", items: conv(t.of) };
      case "nullable": {
        const inner = conv(t.of);
        if (Object.keys(inner).length === 0) return inner; // "any" already allows null
        if (typeof inner.type === "string" && Object.keys(inner).every((k) => k === "type" || k === "format"))
          return { ...inner, type: [inner.type, "null"] };
        return { anyOf: [inner, { type: "null" }] };
      }
      case "ref": {
        const d = byName.get(t.name);
        if (!d) return {};
        if (d.kind === "enum") return { type: "string", enum: d.values };
        const props: Schema = {};
        for (const f of d.fields) props[f.key] = conv(f.type);
        const required = d.fields.filter((f) => !f.optional).map((f) => f.key);
        return { type: "object", properties: props, ...(required.length ? { required } : {}) };
      }
    }
  };
  const body = conv(m.root);
  return { $schema: "https://json-schema.org/draft/2020-12/schema", title: m.rootName, ...body };
}

// ---- Entry point ----

export type TypesResult = { ok: true; text: string } | { ok: false; message: string };

export function generateTypes(json: string, target: Target, rootName = "Root"): TypesResult {
  if (json.trim() === "") return { ok: false, message: "Nothing to convert. Paste a JSON sample." };
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch (err) {
    return { ok: false, message: `Invalid JSON: ${err instanceof Error ? err.message : ""}` };
  }
  if (target === "typescript") return jsonToTypeScript(json, rootName);
  try {
    const m = buildModel(value, rootName);
    switch (target) {
      case "go":
        return { ok: true, text: genGo(m) };
      case "rust":
        return { ok: true, text: genRust(m) };
      case "python-dataclass":
        return { ok: true, text: genPython(m, false) };
      case "python-typeddict":
        return { ok: true, text: genPython(m, true) };
      case "csharp":
        return { ok: true, text: genCSharp(m) };
      case "kotlin":
        return { ok: true, text: genKotlin(m) };
      case "swift":
        return { ok: true, text: genSwift(m) };
      case "zod":
        return { ok: true, text: genZod(m) };
      case "jsonschema":
        return { ok: true, text: JSON.stringify(buildJsonSchema(m), null, 2) + "\n" };
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Could not generate types." };
  }
  return { ok: false, message: `Unknown target ${String(target)}.` };
}
