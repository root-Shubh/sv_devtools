import { test } from "node:test";
import * as assert from "node:assert/strict";
import { generateTypes, buildModel, Target, TARGETS } from "../lab/types";

const SMALL =
  '{"id":1,"first_name":"Ann","email":null,"created":"2026-11-14T10:30:00Z","tags":["a"],"items":[{"k":1},{"k":2,"x":true}]}';

const BIG = JSON.stringify({
  id: 1,
  user_name: "ann",
  score: 1.5,
  born: "1990-05-01",
  uid: "123e4567-e89b-12d3-a456-426614174000",
  type: "admin",
  address: { city: "X" },
  orders: [
    { id: 1, status: "open", total: 10 },
    { id: 2, status: "done", total: 12.5, note: "hi" },
    { id: 3, status: "open", total: 1, note: null },
    { id: 4, status: "done", total: 2 },
    { id: 5, status: "open", total: 3 },
    { id: 6, status: "done", total: 4 }
  ]
});

const gen = (json: string, target: Target): string => {
  const r = generateTypes(json, target);
  assert.equal(r.ok, true, target);
  if (!r.ok) throw new Error("unreachable");
  return r.text;
};

test("Go golden output", () => {
  assert.equal(
    gen(SMALL, "go"),
    [
      "package model",
      "",
      'import "time"',
      "",
      "type Root struct {",
      '\tID        int64     `json:"id"`',
      '\tFirstName string    `json:"first_name"`',
      '\tEmail     any       `json:"email,omitempty"`',
      '\tCreated   time.Time `json:"created"`',
      '\tTags      []string  `json:"tags"`',
      '\tItems     []Item    `json:"items"`',
      "}",
      "",
      "type Item struct {",
      '\tK int64 `json:"k"`',
      '\tX *bool `json:"x,omitempty"`',
      "}",
      ""
    ].join("\n")
  );
});

test("Python TypedDict golden output", () => {
  assert.equal(
    gen(SMALL, "python-typeddict"),
    [
      "from __future__ import annotations",
      "",
      "import datetime",
      "from typing import Any, NotRequired, TypedDict  # NotRequired needs Python 3.11 (or typing_extensions)",
      "",
      "class Item(TypedDict):",
      "    k: int",
      "    x: NotRequired[bool]",
      "",
      "",
      "class Root(TypedDict):",
      "    id: int",
      "    first_name: str",
      "    email: Any | None",
      "    created: datetime.datetime",
      "    tags: list[str]",
      "    items: list[Item]",
      ""
    ].join("\n")
  );
});

test("JSON Schema is draft 2020-12 with required, formats and nullable types", () => {
  const s = JSON.parse(gen(BIG, "jsonschema"));
  assert.equal(s.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(s.type, "object");
  assert.deepEqual(s.properties.born, { type: "string", format: "date" });
  assert.deepEqual(s.properties.uid, { type: "string", format: "uuid" });
  assert.deepEqual(s.properties.score, { type: "number" });
  const order = s.properties.orders.items;
  assert.deepEqual(order.required, ["id", "status", "total"]);
  assert.deepEqual(order.properties.status, { type: "string", enum: ["open", "done"] });
  assert.deepEqual(order.properties.note, { type: ["string", "null"] });
  assert.equal(s.properties.orders.type, "array");
  const small = JSON.parse(gen(SMALL, "jsonschema"));
  assert.deepEqual(small.properties.email, {}); // null alone says nothing about the type
});

test("merged array elements: optional keys, nullable values, int and decimal become decimal", () => {
  const m = buildModel(JSON.parse('[{"a":1,"b":null},{"a":2.5,"b":"x","c":true}]'));
  const item = m.decls.find((d) => d.kind === "object");
  assert.ok(item && item.kind === "object");
  const byKey = Object.fromEntries(item.fields.map((f) => [f.key, f]));
  assert.deepEqual(byKey.a.type, { t: "prim", p: "float" });
  assert.deepEqual(byKey.b.type, { t: "nullable", of: { t: "prim", p: "string" } });
  assert.equal(byKey.b.optional, false);
  assert.equal(byKey.c.optional, true);
});

test("enum-like heuristic needs a small repeated set of plain words", () => {
  const m = buildModel(JSON.parse(BIG));
  assert.ok(m.decls.some((d) => d.kind === "enum" && d.name === "Status"));
  const few = buildModel(JSON.parse('[{"s":"a"},{"s":"b"}]'));
  assert.ok(!few.decls.some((d) => d.kind === "enum"));
  const many = buildModel(JSON.parse(JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ s: "v" + i })))));
  assert.ok(!many.decls.some((d) => d.kind === "enum"));
  const dates = buildModel(
    JSON.parse(JSON.stringify(Array.from({ length: 8 }, (_, i) => ({ d: i % 2 ? "2026-01-01" : "2026-01-02" }))))
  );
  assert.ok(!dates.decls.some((d) => d.kind === "enum"), "dates are dates, not enums");
});

test("every target handles the big sample and shows the expected idioms", () => {
  const expect: Record<Target, RegExp[]> = {
    typescript: [/export interface Root/, /note\?: string \| null/],
    go: [/Note +\*string +`json:"note,omitempty"`/, /type Status string/, /Born +string/, /UserName +string/],
    rust: [
      /pub r#type: String/,
      /pub note: Option<String>/,
      /chrono::NaiveDate/,
      /uuid::Uuid/,
      /#\[serde\(rename = "open"\)\]/
    ],
    "python-dataclass": [
      /@dataclass/,
      /note: str \| None = None/,
      /status: Literal\["open", "done"\]/,
      /datetime\.date/
    ],
    "python-typeddict": [/NotRequired\[str \| None\]/, /class Order\(TypedDict\)/],
    csharp: [/\[JsonPropertyName\("user_name"\)\]/, /public string\? Note/, /DateOnly Born/, /Guid Uid/],
    kotlin: [/@SerialName\("user_name"\) val userName: String/, /val note: String\? = null/, /enum class Status/],
    swift: [/case userName = "user_name"/, /let note: String\?/, /enum Status: String, Codable/],
    zod: [
      /status: z\.enum\(\["open", "done"\]\)/,
      /note: z\.string\(\)\.nullable\(\)\.optional\(\)/,
      /z\.string\(\)\.uuid\(\)/
    ],
    jsonschema: [/"format": "uuid"/]
  };
  assert.equal(TARGETS.length, 10);
  for (const { value } of TARGETS) {
    const text = gen(BIG, value);
    for (const re of expect[value]) assert.match(text, re, `${value}: ${re}`);
  }
});

test("root arrays and scalars get an alias or a schema", () => {
  assert.match(gen('[{"a":1}]', "go"), /type Root \[\]RootItem/);
  assert.match(gen('[{"a":1}]', "rust"), /pub type Root = Vec<RootItem>;/);
  assert.match(gen('[{"a":1}]', "kotlin"), /typealias Root = List<RootItem>/);
  assert.match(gen('[{"a":1}]', "swift"), /typealias Root = \[RootItem\]/);
  assert.match(gen('[{"a":1}]', "python-dataclass"), /Root = list\[RootItem\]/);
  assert.match(gen("[1, 2.5]", "zod"), /export const Root = z\.array\(z\.number\(\)\);/);
  assert.match(gen("[]", "go"), /type Root \[\]any/);
  assert.equal(JSON.parse(gen("42", "jsonschema")).type, "integer");
});

test("awkward keys are renamed safely", () => {
  const j = '{"first-name":"a","class":1,"2fa":true,"héllo":"x"}';
  assert.match(gen(j, "python-typeddict"), /TypedDict\(/); // not valid identifiers: functional form
  assert.match(gen(j, "python-dataclass"), /class_: int/);
  assert.match(gen(j, "rust"), /#\[serde\(rename = "first-name"\)\]\n {4}pub first_name: String/);
  assert.match(gen(j, "kotlin"), /@SerialName\("first-name"\) val firstName: String/);
  assert.match(gen(j, "swift"), /case firstName = "first-name"/);
  assert.match(gen(j, "csharp"), /\[JsonPropertyName\("first-name"\)\]\n {4}public string FirstName/);
  assert.match(gen(j, "zod"), /"first-name": z\.string\(\)/);
});

test("errors: empty input, invalid JSON, nesting limit", () => {
  const empty = generateTypes("  ", "go");
  assert.equal(empty.ok, false);
  const bad = generateTypes("{bad", "rust");
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.message, /^Invalid JSON/);
  const deep = "[".repeat(200) + "]".repeat(200);
  const r = generateTypes(deep, "go");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.message, /nested too deeply/);
});
