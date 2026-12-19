import { test } from "node:test";
import * as assert from "node:assert/strict";
import { findVariables, requestVariables, resolveRequest, resolveText, VariableError } from "../http/variables";
import { emptyRequest } from "../http/types";
import { buildVariables, maskSecrets, secretKey } from "../http/collections";

const dyn = { uuid: () => "00000000-0000-4000-8000-000000000000", now: () => new Date(Date.UTC(2026, 0, 2, 3, 4, 5)) };

test("simple and repeated substitution", () => {
  const r = resolveText("{{host}}/a/{{id}}/{{ id }}", { host: "https://x.test", id: "7" }, dyn);
  assert.equal(r.text, "https://x.test/a/7/7");
  assert.deepEqual(r.used.sort(), ["host", "id"]);
});

test("nested variables resolve recursively", () => {
  const r = resolveText("{{url}}", { url: "{{base}}/v1", base: "https://{{host}}", host: "x.test" }, dyn);
  assert.equal(r.text, "https://x.test/v1");
});

test("missing variables are reported, not blanked", () => {
  const r = resolveText("{{a}} {{b}}", { a: "1" }, dyn);
  assert.deepEqual(r.missing, ["b"]);
  assert.equal(r.text, "1 {{b}}");
});

test("circular references are detected", () => {
  const r = resolveText("{{a}}", { a: "{{b}}", b: "{{a}}" }, dyn);
  assert.ok(r.cyclic.length > 0);
});

test("backslash escapes a literal {{", () => {
  assert.equal(resolveText("\\{{name}} and {{name}}", { name: "v" }, dyn).text, "{{name}} and v");
  assert.deepEqual(findVariables("\\{{x}} {{y}}"), ["y"]);
});

test("built-in dynamic variables", () => {
  assert.equal(resolveText("{{$uuid}}", {}, dyn).text, "00000000-0000-4000-8000-000000000000");
  assert.equal(resolveText("{{$timestamp}}", {}, dyn).text, String(Date.UTC(2026, 0, 2, 3, 4, 5) / 1000));
  assert.equal(resolveText("{{$isoTimestamp}}", {}, dyn).text, "2026-01-02T03:04:05.000Z");
});

test("resolveRequest resolves every field and throws once with all missing names", () => {
  const spec = emptyRequest();
  spec.url = "{{base}}/items";
  spec.headers = [{ key: "X-T", value: "{{tok}}", enabled: true }];
  spec.body = { kind: "json", text: '{"id":"{{id}}"}' };
  spec.auth = { kind: "bearer", token: "{{tok}}" };
  const ok = resolveRequest(spec, { base: "https://x.test", tok: "T", id: "9" }, dyn);
  assert.equal(ok.request.url, "https://x.test/items");
  assert.equal(ok.request.headers[0].value, "T");
  assert.deepEqual(ok.request.body, { kind: "json", text: '{"id":"9"}' });
  assert.deepEqual(ok.request.auth, { kind: "bearer", token: "T" });
  assert.throws(
    () => resolveRequest(spec, { base: "x" }, dyn),
    (e: unknown) =>
      e instanceof VariableError &&
      e.missing.includes("tok") &&
      e.missing.includes("id") &&
      /Undefined variables/.test(e.message)
  );
});

test("disabled rows are not resolved and do not raise errors", () => {
  const spec = emptyRequest();
  spec.url = "https://x.test";
  spec.headers = [{ key: "X", value: "{{nope}}", enabled: false }];
  assert.doesNotThrow(() => resolveRequest(spec, {}, dyn));
  assert.deepEqual(requestVariables(spec), []);
});

test("requestVariables lists names across the request", () => {
  const spec = emptyRequest();
  spec.url = "{{a}}";
  spec.query = [{ key: "k", value: "{{b}}", enabled: true }];
  spec.auth = { kind: "basic", username: "{{u}}", password: "{{p}}" };
  assert.deepEqual(requestVariables(spec).sort(), ["a", "b", "p", "u"]);
});

test("environment variables: secrets come from secret storage, file variables never hide them", async () => {
  const env = {
    name: "dev",
    variables: [
      { key: "host", value: "https://dev.test", secret: false },
      { key: "token", value: "", secret: true }
    ]
  };
  const secrets = new Map([[secretKey("dev", "token"), "S3CRET"]]);
  const built = await buildVariables(env, async (k) => secrets.get(k), { host: "https://file.test", token: "evil" });
  assert.equal(built.vars.host, "https://file.test");
  assert.equal(built.vars.token, "S3CRET");
  assert.ok(built.secretNames.has("token"));
  assert.equal(maskSecrets("Bearer S3CRET", built.vars, built.secretNames), "Bearer ••••");
});
