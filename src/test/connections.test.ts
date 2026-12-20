import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { dbFromForm, serviceFromForm, sshFromForm } from "../ui/connectionsForm";
import { buildConnectionsHtml } from "../ui/connectionsHtml";

const safe = (p: string) => !p.includes(";");

test("an SSH form becomes a connection, with errors by field", () => {
  const ok = sshFromForm({ name: " web ", host: "example.com", user: "deploy", port: "2222" }, [], undefined, safe);
  assert.ok(ok.ok);
  if (ok.ok) assert.deepEqual([ok.value.name, ok.value.port, ok.value.identityFile], ["web", 2222, undefined]);
  const bad = sshFromForm(
    { name: "", host: "-oProxyCommand=x", port: "70000", identityFile: "a;b" },
    [],
    undefined,
    safe
  );
  assert.ok(!bad.ok);
  if (!bad.ok) assert.deepEqual(Object.keys(bad.errors).sort(), ["host", "identityFile", "name", "port"]);
});

test("a new name cannot overwrite another connection, but an edit keeps its own", () => {
  const form = { name: "web", host: "h" };
  assert.equal(sshFromForm(form, ["web"], undefined, safe).ok, false);
  assert.equal(sshFromForm(form, ["web"], "web", safe).ok, true);
  assert.equal(sshFromForm(form, ["web", "api"], "api", safe).ok, false);
});

test("database forms check what each type needs", () => {
  const pg = dbFromForm({ kind: "postgres", name: "r", database: "app", host: "db.local" }, [], undefined);
  assert.ok(pg.ok && pg.value.host === "db.local");
  const lite = dbFromForm(
    { kind: "sqlite", name: "l", database: "C:\\data\\my app.db", host: "ignored" },
    [],
    undefined
  );
  assert.ok(lite.ok && lite.value.host === undefined);
  const bad = dbFromForm({ kind: "mysql", name: "m", database: "", user: "a b" }, [], undefined);
  assert.ok(!bad.ok && bad.errors.database !== undefined && bad.errors.user !== undefined);
  assert.equal(dbFromForm({ kind: "oracle", name: "o", database: "d" }, [], undefined).ok, false);
});

test("service forms need a token once and an https address", () => {
  assert.equal(serviceFromForm({ service: "github", token: "" }, false).ok, false);
  assert.equal(serviceFromForm({ service: "github", token: "" }, true).ok, true);
  const jira = serviceFromForm({ service: "jira", token: "t", url: "http://x.test", email: "me" }, false);
  assert.ok(!jira.ok && jira.errors.url !== undefined && jira.errors.email !== undefined);
  assert.equal(serviceFromForm({ service: "gitlab", token: "t", url: "" }, false).ok, true);
});

test("the Connections page has a strict policy, a valid script and no innerHTML", () => {
  const html = buildConnectionsHtml("abc");
  assert.match(html, /default-src 'none'; style-src 'nonce-abc'; script-src 'nonce-abc';/);
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new vm.Script(script));
  assert.doesNotMatch(script, /innerHTML/);
  for (const m of script.matchAll(/\$\("([a-z-]+)"\)/g)) {
    if (!m[1].endsWith("-")) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
  }
});
