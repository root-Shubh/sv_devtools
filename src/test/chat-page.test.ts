import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { buildChatHtml } from "../ai/chatHtml";

// Just enough of a page to run the chat script and look at what it drew.
class Node {
  children: Node[] = [];
  className = "";
  text = "";
  value = "";
  title = "";
  hidden = false;
  oninput?: () => void;
  focus() {}
  href = "";
  disabled = false;
  scrollTop = 0;
  scrollHeight = 0;
  parent?: Node;
  onclick?: () => void;
  dataset: Record<string, string> = {};
  constructor(readonly tag: string) {}
  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join("");
  }
  appendChild(child: Node) {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }
  append(...children: Node[]) {
    children.forEach((c) => this.appendChild(c));
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  replaceChildren() {
    this.children = [];
  }
  attributes: Record<string, string> = {};
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  getAttribute(name: string) {
    return this.attributes[name];
  }
  addEventListener() {}
  onkeydown?: () => void;
  onchange?: () => void;
  querySelector(selector: string): Node | undefined {
    return this.children.find((c) => `.${c.className}`.startsWith(selector));
  }
  all(tag: string): Node[] {
    return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]);
  }
}

function page() {
  const byId: Record<string, Node> = {};
  const posted: Record<string, unknown>[] = [];
  const html = buildChatHtml("abc");
  // The buttons written into the page, so that a selector finds the same ones a browser would.
  const buttons = [...html.matchAll(/<button ([^>]*)>/g)].map((m) => {
    const node = new Node("button");
    for (const [, name, value] of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) node.attributes[name] = value;
    if (node.attributes.id) byId[node.attributes.id] = node;
    node.dataset.context = node.attributes["data-context"];
    return node;
  });
  const select = (selector: string) =>
    buttons.filter(
      (b) =>
        (b.attributes.class ?? "").split(" ").includes("chip") &&
        (!selector.includes("[data-context]") || "data-context" in b.attributes)
    );
  let receive: (e: object) => void = () => undefined;
  const script = /<script[^>]*>([\s\S]*?)<\/script>/.exec(html)![1];
  vm.runInNewContext(script, {
    acquireVsCodeApi: () => ({ postMessage: (m: { type: string }) => posted.push(m) }),
    document: {
      getElementById: (id: string) => (byId[id] ??= new Node("div")),
      createElement: (tag: string) => new Node(tag),
      createElementNS: (_: string, tag: string) => new Node(tag),
      querySelectorAll: select
    },
    window: { addEventListener: (_: string, f: (e: object) => void) => (receive = f) },
    setTimeout,
    clearTimeout
  });
  const send = (data: object) => receive({ data });
  send({ type: "user", text: "What is this?" });
  const event = (e: object) => send({ type: "event", event: e });
  const say = (text: string) => event({ kind: "text", text });
  const byIdOrMake = (id: string) => (byId[id] ??= new Node("div"));
  return { log: byId.log, button: byIdOrMake, posted, send, event, say, script };
}

test("a reply is formatted: headings, tables, lists, bold and code", () => {
  const p = page();
  p.say("## Summary\n\n**Dev Tool** (`sv-devtools`)\n\n| Area | What |\n|---|---|\n| **Toolbox** | `a|b` |\n\n");
  p.say("1. one\n2. two\n   - nested\n\n```sh\nnpm test\n```\n");
  assert.equal(p.log.all("h3")[0].textContent, "Summary");
  assert.equal(p.log.all("strong")[0].textContent, "Dev Tool");
  assert.deepEqual(
    p.log.all("td").map((c) => c.textContent),
    ["Toolbox", "a|b"]
  );
  assert.equal(p.log.all("ol")[0].all("ul")[0].textContent, "nested");
  assert.equal(p.log.all("pre")[0].textContent, "npm test");
  assert.doesNotMatch(p.log.textContent, /\*\*|\|---|```/);
});

test("names with underscores stay as they are", () => {
  const p = page();
  p.say("see my_file_name and __init__ here");
  assert.equal(p.log.all("em").length, 0);
});

test("links open a project file or a web page, and nothing else", () => {
  const p = page();
  p.say("[guide](docs/user-guide.md#chat) [site](https://example.com) [bad](javascript:alert(1)) <img src=x>");
  p.log.all("button")[0].onclick!();
  assert.deepEqual(
    { ...p.posted.at(-1) },
    {
      type: "open",
      file: "docs/user-guide.md"
    }
  );
  assert.deepEqual(
    p.log.all("a").map((a) => a.href),
    ["https://example.com"]
  );
  assert.equal(p.log.all("img").length, 0);
  assert.doesNotMatch(p.script, /innerHTML\s*=(?!\s*empty)/);
});

test("tool steps sit between the text before and after them", () => {
  const p = page();
  p.say("Looking.\n");
  p.event({ kind: "step", id: "1", action: "read", label: "Read README.md", file: "README.md" });
  p.event({ kind: "stepDone", id: "1", ok: true });
  p.say("Done.\n");
  p.send({ type: "done" });
  assert.deepEqual(
    p.log.children.map((c) => c.className),
    ["msg you", "msg agent md", "step ok", "msg agent md", "files"]
  );
});

test("a notice about silence goes away when the agent answers or the run ends", () => {
  const p = page();
  const notices = () => p.log.children.filter((c) => c.className === "msg notice").length;
  p.send({ type: "notice", message: "No response yet" });
  assert.equal(notices(), 1);
  assert.equal(p.log.children.at(-1)!.textContent, "Working...");
  p.say("Here.\n");
  assert.equal(notices(), 0);
  p.send({ type: "notice", message: "No response yet" });
  p.send({ type: "done", note: "Stopped." });
  assert.equal(notices(), 0);
});

const entry = (kind: string, error = false) => ({
  time: "10:00:00",
  part: "stdout",
  kind,
  summary: "**hi** <img>",
  body: "{}",
  error
});

test("verbose mode lists one entry per event, as plain text, and marks errors", () => {
  const p = page();
  p.send({ type: "raw", entry: entry("init") });
  p.send({ type: "raw", entry: entry("api_retry", true) });
  const rows = p.log.all("details").filter((n) => n.className.startsWith("entry"));
  assert.deepEqual(
    rows.map((r) => r.className),
    ["entry", "entry failed"]
  );
  assert.match(rows[0].textContent, /10:00:00 init \*\*hi\*\* <img>/);
  assert.match(p.log.textContent, /Verbose · 2 events · 1 errors/);
  assert.equal(p.log.all("img").length, 0);
  const only = p.log.all("button").find((b) => b.textContent === "Errors only")!;
  only.onclick!();
  assert.equal(p.log.all("details")[0].className, "raw errors-only");
});

test("a very long run keeps only the newest entries on screen", () => {
  const p = page();
  for (let i = 0; i < 520; i++) p.send({ type: "raw", entry: entry("event") });
  assert.equal(p.log.all("details").filter((n) => n.className === "entry").length, 500);
  assert.match(p.log.textContent, /520 events/);
});

test("the verbose button reflects the saved choice", () => {
  const p = page();
  p.send({ type: "init", agents: [], verbose: true });
  p.button("verbose").onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "verbose", on: false });
});

const row = {
  id: "aaaaaaaa-1",
  title: "<img> title",
  modified: 0,
  count: 2,
  project: "app",
  cwd: "/app",
  snippet: "…found…"
};

test("History asks for the list, draws it as text and opens a session by its id only", () => {
  const p = page();
  const history = p.button("past-button");
  history.onclick!();
  assert.equal(history.attributes["aria-pressed"], "true");
  assert.equal(p.button("past").hidden, false);
  assert.equal(p.log.hidden, true);
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "history", seq: 1, query: "", all: false });
  p.send({ type: "sessions", seq: 1, rows: [row], reset: true, done: true, folder: "/c", note: "" });
  const list = p.button("past-list");
  assert.match(list.textContent, /<img> title.*2 messages · app…found…/);
  list.all("button")[0].onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "openSession", id: "aaaaaaaa-1" });
  assert.equal(p.log.hidden, false);
});

test("an older search does not overwrite a newer one, and an empty list says where it looked", () => {
  const p = page();
  p.button("past-button").onclick!();
  p.button("past-query").value = "abc";
  p.button("past-all").onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "history", seq: 2, query: "abc", all: true });
  p.send({ type: "sessions", seq: 1, rows: [row], reset: true, done: true });
  assert.equal(p.button("past-list").children.length, 0);
  p.button("past-query").value = "";
  p.send({ type: "sessions", seq: 2, rows: [], reset: true, done: true, all: true, folder: "/home/.claude", note: "" });
  assert.match(p.button("past-status").textContent, /No sessions found in \/home\/\.claude.*Choose folder/);
  p.button("past-folder").onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "chooseFolder" });
  p.button("past-button").onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "historyClose" });
});

test("a past conversation is drawn with its steps, and can ask for earlier messages", () => {
  const p = page();
  const items = [
    { user: "<img> question" },
    { event: { kind: "step", id: "1", action: "read", label: "Read a.ts", file: "a.ts" } },
    { event: { kind: "stepDone", id: "1", ok: true } },
    { event: { kind: "text", text: "**answer**" } },
    { user: "and this" }
  ];
  p.send({ type: "history", title: "Old", cwd: "/app", items, earlier: 3 });
  assert.deepEqual(
    p.log.children.map((c) => c.className),
    ["banner", "earlier", "msg you", "step ok", "msg agent md", "files", "msg you"]
  );
  assert.doesNotMatch(p.log.textContent, /No output|Working|What is this/);
  assert.equal(p.log.all("img").length, 0);
  p.log.all("button").find((b) => b.className === "earlier")!.onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "earlier" });
  assert.equal(p.button("send").disabled, false);
});

test("a read-only conversation cannot be sent to until New", () => {
  const p = page();
  p.send({ type: "history", title: "Old", items: [], earlier: 0, readOnly: "Read only: gone." });
  assert.match(p.log.textContent, /Read only: gone/);
  assert.equal(p.button("send").disabled, true);
  p.send({ type: "cleared" });
  assert.equal(p.button("send").disabled, false);
});

test("the Chat and Terminal switch shows which side is live, and only that side takes input", () => {
  const p = page();
  const agent = p.button("agent");
  const composer = p.button("composer");
  const note = p.button("side-note");
  agent.value = "claude";
  p.send({ type: "done" });
  p.button("input").value = "carry this over";
  p.button("terminal").onclick!();
  assert.deepEqual(
    { ...p.posted.at(-1), context: [] },
    { type: "terminal", text: "carry this over", agent: "claude", mode: "", context: [] }
  );
  assert.equal(p.button("input").value, "carry this over", "kept until the terminal has it");
  p.send({ type: "side", side: "terminal", open: true });
  assert.equal(p.button("input").value, "");
  assert.equal(composer.hidden, true);
  assert.equal(agent.disabled, true);
  assert.equal(p.button("terminal").attributes["aria-pressed"], "true");
  assert.equal(p.button("side-chat").attributes["aria-pressed"], "false");
  assert.match(note.textContent, /Live in the terminal/);
  p.button("side-chat").onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "chat" });
  p.send({ type: "side", side: "chat", open: true });
  assert.equal(composer.hidden, false);
  assert.equal(agent.disabled, false);
  assert.match(note.textContent, /Sending a message here closes it/);
  p.send({ type: "user", text: "busy now" });
  assert.equal(p.button("terminal").disabled, true);
  p.send({ type: "done" });
  assert.equal(p.button("terminal").disabled, false);
  agent.value = "codex";
  agent.onchange!();
  assert.equal(p.button("side-chat").hidden, true);
  assert.equal(note.hidden, true);
});

test("Send becomes Stop while a reply is running", () => {
  const p = page();
  const send = p.button("send");
  assert.equal(send.textContent, "Stop");
  assert.equal(send.disabled, false);
  send.onclick!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "stop" });
  p.send({ type: "done" });
  assert.equal(send.textContent, "Send");
  p.button("input").value = "hello";
  send.onclick!();
  assert.equal(p.posted.at(-1)!.type, "send");
  assert.equal(p.posted.at(-1)!.text, "hello");
});

test("a tool call is a card with its status, its change as text, and its output", () => {
  const p = page();
  p.event({ kind: "step", id: "1", action: "edit", label: "Edit a.ts", file: "a.ts", diff: ["-<img>", "+b"] });
  const card = p.log.all("details")[0];
  assert.equal(card.className, "step running");
  assert.match(card.textContent, /Edit.*a\.ts.*running/);
  p.event({ kind: "stepDone", id: "1", ok: false, output: "no <b> match" });
  assert.equal(card.className, "step failed");
  assert.match(card.textContent, /failed/);
  assert.match(card.textContent, /-<img>\+bno <b> match/);
  assert.equal(p.log.all("img").length, 0);
});

test("the status line shows only what the agent reported", () => {
  const p = page();
  const status = p.button("status");
  p.button("agent").value = "claude";
  p.send({ type: "done" });
  assert.equal(status.hidden, true);
  p.send({ type: "user", text: "hi", agent: "claude" });
  p.event({ kind: "meta", model: "m-1", session: "12345678-abcd" });
  assert.equal(status.textContent, "m-1session 12345678");
  p.event({ kind: "meta", tokens: { input: 1500, output: 20 } });
  assert.match(status.textContent, /1\.5k in · 20 out/);
  p.send({ type: "done" });
  p.send({ type: "cleared" });
  assert.equal(status.hidden, true);
});

test('"/" offers the commands and skills by name, and completes the one chosen', () => {
  const p = page();
  p.send({ type: "done" });
  p.button("agent").value = "claude";
  const input = p.button("input");
  const list = p.button("suggest");
  input.value = "/re";
  input.oninput!();
  assert.deepEqual({ ...p.posted.at(-1) }, { type: "commands" });
  p.send({
    type: "commands",
    items: [
      { name: "review", kind: "command", scope: "project" },
      { name: "other", kind: "skill", scope: "user" }
    ]
  });
  assert.equal(list.hidden, false);
  assert.equal(list.children.length, 1);
  assert.match(list.textContent, /\/review.*project command/);
  list.children[0].onclick!();
  assert.equal(input.value, "/review ");
  assert.equal(list.hidden, true);
});

test("the menu holds Set up, Pop out, Verbose and the Claude folder", () => {
  const p = page();
  for (const [id, type] of [
    ["setup", "configure"],
    ["popout", "popout"],
    ["verbose", "verbose"],
    ["claude-folder", "claudeFolder"]
  ]) {
    p.button(id).onclick!();
    assert.equal(p.posted.at(-1)!.type, type);
  }
});
