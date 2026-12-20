import { test } from "node:test";
import * as assert from "node:assert/strict";

// A stand-in for the parts of the vscode API the Connections class uses.
const state = new Map<string, unknown>();
const secrets = new Map<string, string>();
const settings = new Map<string, unknown>();
const posted: { type: string; [key: string]: unknown }[] = [];
let receive: (msg: object) => void = () => undefined;
let answer: string | undefined;

const fake = {
  EventEmitter: class {
    event = () => undefined;
    fire = () => undefined;
  },
  Uri: { joinPath: () => ({}) },
  ViewColumn: { Active: 1 },
  ConfigurationTarget: { Global: 1 },
  CancellationError: class extends Error {},
  workspace: {
    getConfiguration: () => ({
      get: (key: string, fallback: unknown) => settings.get(key) ?? fallback,
      update: async (key: string, value: unknown) => void settings.set(key, value)
    })
  },
  window: {
    showWarningMessage: async () => answer,
    showErrorMessage: async () => undefined,
    createWebviewPanel: () => ({
      reveal: () => undefined,
      onDidDispose: () => undefined,
      webview: {
        set html(_: string) {},
        onDidReceiveMessage: (f: (msg: object) => void) => (receive = f),
        postMessage: async (m: { type: string }) => void posted.push(m)
      }
    })
  }
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  return request === "vscode" ? fake : load.call(this, request, ...rest);
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Connections } = require("../ui/connections") as typeof import("../ui/connections");
Module._load = load;

const connections = new Connections({
  globalState: {
    get: (key: string, fallback: unknown) => state.get(key) ?? fallback,
    update: async (key: string, value: unknown) => void state.set(key, value)
  },
  secrets: {
    get: async (key: string) => secrets.get(key),
    store: async (key: string, value: string) => void secrets.set(key, value),
    delete: async (key: string) => void secrets.delete(key)
  }
} as never);
connections.show();

const send = async (msg: object) => {
  posted.length = 0;
  receive(msg);
  await new Promise((r) => setTimeout(r, 10));
};
const names = () => connections.db().map((c) => c.name);
const db = (name: string, password = "") => ({ kind: "postgres", name, database: "app", password });

test("saving, renaming and editing keep order and the saved password", async () => {
  // Data as version 1.0.0 stored it.
  state.set("devtool.db", [
    { kind: "postgres", name: "one", database: "app" },
    { kind: "postgres", name: "two", database: "app" }
  ]);
  secrets.set("devtool.db.one", "s3cret");

  await send({ type: "save", kind: "db", original: "one", values: db("uno") });
  assert.deepEqual(names(), ["uno", "two"]);
  assert.equal(secrets.get("devtool.db.uno"), "s3cret");
  assert.equal(secrets.has("devtool.db.one"), false);

  await send({ type: "save", kind: "db", original: "uno", values: db("uno", "new") });
  assert.equal(secrets.get("devtool.db.uno"), "new");
});

test("a new connection cannot take an existing name", async () => {
  await send({ type: "save", kind: "db", values: db("two", "x") });
  assert.equal(posted[0].type, "invalid");
  assert.deepEqual(names(), ["uno", "two"]);
  assert.equal(secrets.has("devtool.db.two"), false);
});

test("the page is never sent a password or token", async () => {
  secrets.set("devtool.token.github", "tok-123");
  await send({ type: "ready" });
  const sent = JSON.stringify(posted);
  assert.match(sent, /"hasSecret":true/);
  assert.doesNotMatch(sent, /new|tok-123|s3cret/);
});

test("delete asks first and removes the secret with the connection", async () => {
  answer = undefined;
  await send({ type: "remove", kind: "db", name: "uno" });
  assert.deepEqual(names(), ["uno", "two"]);
  answer = "Delete";
  await send({ type: "remove", kind: "db", name: "uno" });
  assert.deepEqual(names(), ["two"]);
  assert.equal(secrets.has("devtool.db.uno"), false);
});

test("a service form saves settings and keeps the token when left empty", async () => {
  const jira = { service: "jira", url: "https://x.atlassian.net", email: "a@b.c" };
  await send({ type: "save", kind: "service", values: { ...jira, token: "t1" } });
  await send({ type: "save", kind: "service", values: { ...jira, token: "" } });
  assert.equal(secrets.get("devtool.token.jira"), "t1");
  assert.equal(settings.get("jira.url"), jira.url);
  answer = "Remove";
  await send({ type: "remove", kind: "service", name: "jira" });
  assert.equal(secrets.has("devtool.token.jira"), false);
});
