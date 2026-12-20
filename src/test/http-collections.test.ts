import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  addFolder,
  addRequest,
  countRequests,
  emptyStore,
  exportCollection,
  findItem,
  MAX_IMPORT_BYTES,
  parseStore,
  removeItem,
  serializeStore,
  validateCollection
} from "../http/collections";
import { emptyRequest } from "../http/types";
import { buildUrl, encodeBody, prepareRequest, splitUrlQuery } from "../http/prepare";

const good = {
  format: "devtool-http-collection",
  version: 1,
  name: "Pets",
  items: [
    {
      type: "request",
      name: "List",
      request: { method: "get", url: "https://x.test/pets", headers: [{ key: "Accept", value: "*/*" }] }
    },
    {
      type: "folder",
      name: "Admin",
      items: [{ type: "request", name: "Del", request: { method: "DELETE", url: "https://x.test/pets/1" } }]
    }
  ],
  environments: [
    {
      name: "dev",
      variables: [
        { key: "host", value: "h" },
        { key: "token", value: "LEAK", secret: true }
      ]
    }
  ]
};

test("a valid collection imports and is normalised", () => {
  const r = validateCollection(JSON.stringify(good));
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.value.name, "Pets");
  assert.equal(countRequests(r.value.items), 2);
  const first = r.value.items[0];
  assert.equal(first.type === "request" ? first.request.method : "", "GET");
  assert.equal(first.type === "request" ? first.request.headers[0].enabled : false, true);
});

test("secret variable values in a file are dropped", () => {
  const r = validateCollection(JSON.stringify(good));
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.value.environments[0].variables[1].value, "");
});

test("invalid imports are rejected with a reason", () => {
  const bad = (v: unknown): string[] => {
    const r = validateCollection(typeof v === "string" ? v : JSON.stringify(v));
    assert.equal(r.ok, false);
    return r.ok ? [] : r.errors;
  };
  assert.match(bad("{nope")[0], /Not valid JSON/);
  assert.match(bad([1])[0], /object/);
  assert.match(bad({ ...good, format: "other" })[0], /format/);
  assert.match(bad({ ...good, version: 2 })[0], /version/);
  assert.match(bad({ ...good, items: "x" })[0], /array/);
  assert.match(
    bad({ ...good, items: [{ type: "request", name: "x", request: { method: "G ET", url: "u" } }] })[0],
    /method/
  );
  assert.match(bad({ ...good, items: [{ type: "request", name: "x", request: { method: "GET", url: 5 } }] })[0], /url/);
});

test("good items survive next to bad ones, with warnings", () => {
  const r = validateCollection(JSON.stringify({ ...good, items: [...good.items, { type: "nope" }, 7] }));
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(countRequests(r.value.items), 2);
    assert.equal(r.warnings.length, 2);
  }
});

test("size cap, nesting cap and unknown keys", () => {
  const huge = JSON.stringify({ ...good, pad: "x".repeat(MAX_IMPORT_BYTES) });
  const r = validateCollection(huge);
  assert.equal(r.ok, false);
  let nested: unknown = { type: "folder", name: "leaf", items: [] };
  for (let i = 0; i < 12; i++) nested = { type: "folder", name: "f" + i, items: [nested] };
  const deep = validateCollection(JSON.stringify({ ...good, items: [nested] }));
  assert.ok(deep.ok ? deep.warnings.some((w) => /nested/.test(w)) : true);
  const polluted = validateCollection(
    JSON.stringify({
      ...good,
      items: [{ type: "request", name: "p", request: { method: "GET", url: "u", __proto__: { x: 1 }, evil: 1 } }]
    })
  );
  assert.ok(polluted.ok);
  if (polluted.ok) {
    const it = polluted.value.items[0];
    assert.ok(it.type === "request" && !("evil" in it.request));
  }
});

test("stored file never contains literal credentials or secret values", () => {
  const spec = emptyRequest();
  spec.url = "https://x.test/?api_key=abc";
  spec.auth = { kind: "bearer", token: "literal-token" };
  spec.headers = [
    { key: "Authorization", value: "Bearer lit", enabled: true },
    { key: "X-Ok", value: "1", enabled: true }
  ];
  const store = emptyStore();
  store.items = addRequest([], "r", spec);
  store.environments = [
    {
      name: "dev",
      variables: [
        { key: "t", value: "SECRETVALUE", secret: true },
        { key: "h", value: "host", secret: false }
      ]
    }
  ];
  const { text, removed } = serializeStore(store);
  for (const leak of ["literal-token", "Bearer lit", "abc", "SECRETVALUE"]) assert.ok(!text.includes(leak), leak);
  assert.ok(text.includes("host"));
  assert.ok(removed >= 3);
  const back = parseStore(text);
  assert.equal(countRequests(back.items), 1);
  assert.equal(back.environments[0].variables[0].secret, true);
});

test("export omits secrets; stored JSON is readable (indented, trailing newline)", () => {
  const store = emptyStore();
  store.items = addFolder([], "F");
  store.environments = [{ name: "d", variables: [{ key: "t", value: "S", secret: true }] }];
  const out = exportCollection("N", store, true);
  assert.ok(!out.includes('"S"'));
  assert.ok(out.endsWith("\n"));
  assert.match(out, /\n {2}"name": "N"/);
  assert.ok(validateCollection(out).ok);
  assert.ok(!exportCollection("N", store, false).includes("environments"));
});

test("tree helpers", () => {
  let items = addFolder([], "A");
  const folder = items[0];
  items = addRequest(items, "in", emptyRequest(), folder.id);
  items = addRequest(items, "top", emptyRequest());
  assert.equal(countRequests(items), 2);
  const inner = folder.type === "folder" ? findItem(items, folder.id) : undefined;
  assert.equal(inner?.type === "folder" ? inner.items.length : 0, 1);
  assert.equal(countRequests(removeItem(items, folder.id)), 1);
  assert.deepEqual(parseStore("garbage"), emptyStore());
});

test("URL building and splitting", () => {
  assert.equal(
    buildUrl("https://x.test/a", [{ key: "q", value: "a b&c", enabled: true }]),
    "https://x.test/a?q=a%20b%26c"
  );
  assert.equal(
    buildUrl("https://x.test/a?x=1#h", [{ key: "q", value: "1", enabled: true }]),
    "https://x.test/a?x=1&q=1#h"
  );
  assert.equal(buildUrl("https://x.test", [{ key: "q", value: "1", enabled: false }]), "https://x.test");
  assert.deepEqual(splitUrlQuery("{{h}}/a?x=1&y=%7B"), {
    url: "{{h}}/a",
    query: [
      { key: "x", value: "1", enabled: true },
      { key: "y", value: "{", enabled: true }
    ]
  });
});

test("prepareRequest folds auth into headers or query, without overriding explicit headers", () => {
  const base = emptyRequest();
  base.url = "https://x.test/a";
  const bearer = prepareRequest({ ...base, auth: { kind: "bearer", token: "T" } });
  assert.deepEqual(bearer.headers, [["Authorization", "Bearer T"]]);
  const basic = prepareRequest({ ...base, auth: { kind: "basic", username: "u", password: "p:q" } });
  assert.deepEqual(basic.headers, [["Authorization", "Basic " + Buffer.from("u:p:q").toString("base64")]]);
  const keyQuery = prepareRequest({ ...base, auth: { kind: "apikey", name: "k", value: "v 1", in: "query" } });
  assert.equal(keyQuery.url, "https://x.test/a?k=v%201");
  const keyHeader = prepareRequest({ ...base, auth: { kind: "apikey", name: "X-Key", value: "v", in: "header" } });
  assert.deepEqual(keyHeader.headers, [["X-Key", "v"]]);
  const explicit = prepareRequest({
    ...base,
    headers: [{ key: "authorization", value: "Mine", enabled: true }],
    auth: { kind: "bearer", token: "T" }
  });
  assert.deepEqual(explicit.headers, [["authorization", "Mine"]]);
  const json = prepareRequest({ ...base, method: "post", body: { kind: "json", text: "{}" } });
  assert.equal(json.method, "POST");
  assert.deepEqual(json.headers, [["Content-Type", "application/json"]]);
});

test("encodeBody: multipart reads files through the injected reader", () => {
  const enc = encodeBody({ type: "multipart", fields: [{ name: 'a"b', value: "/p/x.bin", isFile: true }] }, () =>
    Buffer.from("DATA")
  );
  assert.match(enc.contentType ?? "", /^multipart\/form-data; boundary=----DevToolBoundary[0-9a-f]+$/);
  const text = enc.data?.toString() ?? "";
  assert.match(text, /name="a_b"; filename="x.bin"/);
  assert.match(text, /DATA/);
  assert.throws(() => encodeBody({ type: "file", path: "/big" }, () => Buffer.alloc(51 * 1024 * 1024)), /50 MB/);
});
