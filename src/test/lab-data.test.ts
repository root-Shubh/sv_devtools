import { test } from "node:test";
import * as assert from "node:assert/strict";
import { parseYaml, toYaml } from "../lab/yaml";
import { parseToml, toToml } from "../lab/toml";
import { parseXml, toXml } from "../lab/xml";
import { convertData, detectFormat, parseDelimited, Format } from "../lab/data";

const lines = (...l: string[]): string => l.join("\n");

// ---- YAML ----

test("YAML: scalars, comments, maps and nesting", () => {
  const doc = lines(
    "# a comment",
    "name: Dev Tool   # trailing comment",
    "version: 2",
    "ratio: 1.5",
    "enabled: true",
    "off: false",
    "nothing: null",
    "tilde: ~",
    "empty:",
    'quoted: "a: b # not a comment"',
    "single: 'it''s'",
    "url: http://example.com/a#b",
    "nested:",
    "  deep:",
    "    key: value",
    "  other: 1"
  );
  assert.deepEqual(parseYaml(doc), {
    name: "Dev Tool",
    version: 2,
    ratio: 1.5,
    enabled: true,
    off: false,
    nothing: null,
    tilde: null,
    empty: null,
    quoted: "a: b # not a comment",
    single: "it's",
    url: "http://example.com/a#b",
    nested: { deep: { key: "value" }, other: 1 }
  });
});

test("YAML: sequences, sequences of maps, and a sequence at the key indent", () => {
  const doc = lines(
    "fruits:",
    "- apple",
    "- banana",
    "people:",
    "  - name: Ann",
    "    age: 31",
    "  - name: Bo",
    "    tags: [a, b]",
    "matrix:",
    "  - - 1",
    "    - 2",
    "  - - 3"
  );
  assert.deepEqual(parseYaml(doc), {
    fruits: ["apple", "banana"],
    people: [
      { name: "Ann", age: 31 },
      { name: "Bo", tags: ["a", "b"] }
    ],
    matrix: [[1, 2], [3]]
  });
  assert.deepEqual(parseYaml("- 1\n- two\n- 3.5"), [1, "two", 3.5]);
});

test("YAML: flow collections, also over several lines", () => {
  assert.deepEqual(parseYaml('a: {x: 1, y: [1, 2, {z: "q"}]}\nb: []\nc: {}'), {
    a: { x: 1, y: [1, 2, { z: "q" }] },
    b: [],
    c: {}
  });
  assert.deepEqual(parseYaml("list: [1,\n  2,\n  3]\nnext: ok"), { list: [1, 2, 3], next: "ok" });
});

test("YAML: multi-line strings", () => {
  const doc = lines(
    "literal: |",
    "  line one",
    "    indented",
    "  line three",
    "folded: >",
    "  these words",
    "  join up",
    "",
    "  new paragraph",
    "strip: |-",
    "  no newline",
    "keep: |+",
    "  kept",
    "",
    "after: x"
  );
  assert.deepEqual(parseYaml(doc), {
    literal: "line one\n  indented\nline three\n",
    folded: "these words join up\nnew paragraph\n",
    strip: "no newline",
    keep: "kept\n\n",
    after: "x"
  });
});

test("YAML: a leading document marker, CRLF and plain scalars on several lines", () => {
  assert.deepEqual(parseYaml("---\r\na: 1\r\nb:\r\n  - x\r\n"), { a: 1, b: ["x"] });
  assert.deepEqual(parseYaml("text: this is\n  one scalar\nnext: 2"), { text: "this is one scalar", next: 2 });
});

test("YAML: clear errors for unsupported and broken input", () => {
  assert.throws(() => parseYaml("a: &x 1"), /anchors .* not supported/);
  assert.throws(() => parseYaml("a: *x"), /aliases .* not supported/);
  assert.throws(() => parseYaml("a: !!str 1"), /tags .* not supported/);
  assert.throws(() => parseYaml("a: 1\n---\nb: 2"), /several documents/);
  assert.throws(() => parseYaml("a: 1\na: 2"), /duplicate key "a"/);
  assert.throws(() => parseYaml("a:\n\tb: 1"), /tabs/);
  assert.throws(() => parseYaml("a: [1, 2"), /missing \]|unexpected/);
  assert.throws(() => parseYaml('a: "open'), /unterminated/);
  assert.throws(() => parseYaml("a: 1\n  b: 2\n c: 3"), /YAML line/);
});

test("YAML: writer output reads back to the same value", () => {
  const value = {
    name: "x: y",
    numberLike: "123",
    bool: "true",
    empty: "",
    list: [1, "two", null, true, [1, 2], { a: 1, b: [] }, {}],
    multi: "one\ntwo\n",
    strip: "one\ntwo",
    deep: { a: { b: { c: [1, { d: "e" }] } } },
    "odd key": 1,
    emptyList: [],
    emptyMap: {}
  };
  const text = toYaml(value);
  assert.deepEqual(parseYaml(text), value);
  assert.match(text, /multi: \|\n {2}one\n {2}two\n/);
  assert.match(text, /numberLike: "123"/);
});

// ---- TOML ----

test("TOML: values, tables and arrays of tables", () => {
  const doc = lines(
    "# comment",
    'title = "Example"',
    "count = 1_000",
    "hex = 0xff",
    "ratio = 3.14",
    "on = true",
    "when = 2026-11-14T10:30:00Z",
    'tags = [ "a", "b", # c',
    '  "c" ]',
    "point = { x = 1, y = 2 }",
    "literal = 'C:\\path'",
    "",
    "[server]",
    'host = "localhost"',
    "ports = [80, 443]",
    "",
    "[server.tls]",
    "enabled = false",
    "",
    "[[products]]",
    'name = "Hammer"',
    "",
    "[[products]]",
    'name = "Nail"',
    "dotted.key = 1"
  );
  assert.deepEqual(parseToml(doc), {
    title: "Example",
    count: 1000,
    hex: 255,
    ratio: 3.14,
    on: true,
    when: "2026-11-14T10:30:00Z",
    tags: ["a", "b", "c"],
    point: { x: 1, y: 2 },
    literal: "C:\\path",
    server: { host: "localhost", ports: [80, 443], tls: { enabled: false } },
    products: [{ name: "Hammer" }, { name: "Nail", dotted: { key: 1 } }]
  });
});

test("TOML: multi-line strings", () => {
  const doc = "a = \"\"\"\nfirst\nsecond \\\n   joined\"\"\"\nb = '''\nraw \\n text\n'''";
  assert.deepEqual(parseToml(doc), { a: "first\nsecond joined", b: "raw \\n text\n" });
});

test("TOML: errors name the line", () => {
  assert.throws(() => parseToml("a = 1\na = 2"), /TOML line 2: duplicate key/);
  assert.throws(() => parseToml("a = nope"), /TOML line 1: cannot read the value/);
  assert.throws(() => parseToml("[a]\nx = 1\n[a]\ny = 2"), /defined twice/);
  assert.throws(() => parseToml('a = "open'), /unterminated/);
  assert.throws(() => parseToml("a = [1, 2"), /missing \]/);
  assert.throws(() => parseToml("x = inf"), /cannot be written in JSON/);
  assert.throws(() => parseToml("a = 1 b = 2"), /end of the line/);
});

test("TOML: writer output reads back", () => {
  const value = {
    title: "x",
    n: 1.5,
    list: [1, 2],
    server: { host: "h", tls: { on: true } },
    items: [{ a: 1 }, { a: 2, sub: { z: "q" } }],
    mixed: [1, "two", { a: 1 }],
    "odd key": "v"
  };
  assert.deepEqual(parseToml(toToml(value)), value);
  assert.throws(() => toToml({ a: null }), /no null/);
  assert.throws(() => toToml([1]), /object at the top level/);
});

// ---- XML ----

test("XML: elements, attributes, text, CDATA, entities and repeated names", () => {
  const doc = lines(
    '<?xml version="1.0"?>',
    "<!-- note -->",
    '<library name="City &amp; Co">',
    '  <book id="1"><title>A &lt;B&gt;</title><tag>x</tag><tag>y</tag></book>',
    "  <note><![CDATA[1 < 2]]></note>",
    "  <empty/>",
    "  &#65;",
    "</library>"
  );
  assert.deepEqual(parseXml(doc), {
    library: {
      "@name": "City & Co",
      book: { "@id": "1", title: "A <B>", tag: ["x", "y"] },
      note: "1 < 2",
      empty: "",
      "#text": "A"
    }
  });
});

test("XML: errors have a position", () => {
  assert.throws(() => parseXml("<a><b></a>"), /line 1, column 7: <\/a> does not match <b>/);
  assert.throws(() => parseXml("<a>"), /never closed/);
  assert.throws(() => parseXml("<a x=1/>"), /must be quoted/);
  assert.throws(() => parseXml("<a>&nope;</a>"), /unknown entity/);
  assert.throws(() => parseXml("hello"), /no root element/);
  assert.throws(() => parseXml("<a/><b/>"), /after the root/);
  assert.throws(() => parseXml("<a>\n<b>\n</c></b></a>"), /line 3/);
});

test("XML: writer, escaping and a round trip", () => {
  const value = { library: { "@name": "A&B", book: [{ title: "T<1>" }, { title: "T2" }], empty: null } };
  const text = toXml(value);
  assert.equal(
    text,
    lines(
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<library name="A&amp;B">',
      "  <book>",
      "    <title>T&lt;1&gt;</title>",
      "  </book>",
      "  <book>",
      "    <title>T2</title>",
      "  </book>",
      "  <empty/>",
      "</library>",
      ""
    )
  );
  assert.deepEqual(parseXml(text), {
    library: { "@name": "A&B", book: [{ title: "T<1>" }, { title: "T2" }], empty: "" }
  });
  assert.match(toXml([1, 2]), /<root>\s*<item>1<\/item>\s*<item>2<\/item>\s*<\/root>/);
  assert.match(toXml({ a: 1, b: 2 }), /^<\?xml[^>]*\?>\n<root>/);
  assert.throws(() => toXml({ "bad key": 1, b: 2 }), /cannot be used as an XML element name/);
});

// ---- CSV and NDJSON ----

test("CSV: quotes, embedded newlines, other delimiters and type inference", () => {
  assert.deepEqual(parseDelimited('a,b\n"x, y","line1\nline2"\n', ","), [
    ["a", "b"],
    ["x, y", "line1\nline2"]
  ]);
  const r = convertData("name;age;ok;zip\nAnn;31;true;007\n", "csv", "json", { indent: 0 });
  assert.equal(r.ok && r.text.trim(), '[{"name":"Ann","age":31,"ok":true,"zip":"007"}]');
  const raw = convertData("a,b\n1,2\n", "csv", "json", { indent: 0, inferTypes: false });
  assert.equal(raw.ok && raw.text.trim(), '[{"a":"1","b":"2"}]');
  const bad = convertData('a\n"open', "csv", "json");
  assert.equal(bad.ok, false);
});

test("CSV output: union of keys in first-seen order, nested values as JSON, quoting", () => {
  const r = convertData('[{"a":1,"b":"x,y"},{"a":2,"c":{"k":1}}]', "json", "csv");
  assert.equal(r.ok && r.text, 'a,b,c\n1,"x,y",\n2,,"{""k"":1}"\n');
  const single = convertData('{"a":1}', "json", "csv");
  assert.equal(single.ok && single.text, "a\n1\n");
  const scalars = convertData("[1,2]", "json", "csv");
  assert.equal(scalars.ok && scalars.text, "value\n1\n2\n");
  assert.equal(convertData("3", "json", "csv").ok, false);
});

test("NDJSON both ways, with the failing line named", () => {
  const r = convertData('{"a":1}\n\n{"a":2}\n', "ndjson", "json", { indent: 0 });
  assert.equal(r.ok && r.text.trim(), '[{"a":1},{"a":2}]');
  const back = convertData('[{"a":1},{"a":2}]', "json", "ndjson");
  assert.equal(back.ok && back.text, '{"a":1}\n{"a":2}\n');
  const bad = convertData('{"a":1}\n{oops}', "ndjson", "json");
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.message, /NDJSON line 2/);
});

// ---- The converter ----

test("every pair of formats converts a common document and keeps key order", () => {
  const source = '{"zeta":1,"alpha":{"list":[1,2,3],"name":"x"},"beta":"text"}';
  const formats: Format[] = ["json", "yaml", "toml", "xml"];
  for (const via of formats) {
    const step = convertData(source, "json", via);
    assert.equal(step.ok, true, via);
    if (!step.ok) continue;
    const back = convertData(step.text, via, "json", { indent: 0 });
    assert.equal(back.ok, true, via);
    if (!back.ok) continue;
    const parsed = JSON.parse(back.text);
    if (via === "xml") {
      // XML has no numbers: values come back as text, wrapped in the root element.
      assert.deepEqual(Object.keys(parsed.root), ["zeta", "alpha", "beta"]);
    } else {
      assert.deepEqual(parsed, JSON.parse(source), via);
      // TOML must write plain values before tables, so only its order of tables may differ.
      if (via !== "toml") assert.deepEqual(Object.keys(parsed), ["zeta", "alpha", "beta"], via);
    }
  }
});

test("convert reports errors clearly and enforces the size cap", () => {
  const e = convertData("{bad", "json", "yaml");
  assert.equal(e.ok, false);
  if (!e.ok) assert.match(e.message, /^Invalid JSON/);
  assert.equal(convertData("", "json", "yaml").ok, false);
  const big = convertData("x".repeat(2_000_001), "json", "yaml");
  assert.equal(big.ok, false);
  if (!big.ok) assert.match(big.message, /2 million/);
  const toml = convertData("[1,2]", "json", "toml");
  assert.equal(toml.ok, false);
});

test("auto detection picks the format and says which one it read", () => {
  assert.equal(detectFormat('{"a":1}'), "json");
  assert.equal(detectFormat('{"a":1}\n{"a":2}'), "ndjson");
  assert.equal(detectFormat("<a><b/></a>"), "xml");
  assert.equal(detectFormat('[server]\nhost = "x"'), "toml");
  assert.equal(detectFormat("name: x\nlist:\n  - 1"), "yaml");
  assert.equal(detectFormat("a,b\n1,2\n3,4"), "csv");
  assert.equal(detectFormat(""), undefined);
  const r = convertData("name: x\nn: 1", "auto", "json", { indent: 0 });
  assert.equal(r.ok && r.from, "yaml");
  const bad = convertData("<a><b></a>", "auto", "json");
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.message, /^Read as XML/);
});

test("deeply nested input is refused, not crashed on", () => {
  const deep = "[".repeat(5000) + "]".repeat(5000);
  const y = convertData(deep, "yaml", "json");
  assert.equal(y.ok, false);
  const x = convertData("<a>".repeat(500) + "</a>".repeat(500), "xml", "json");
  assert.equal(x.ok, false);
});
