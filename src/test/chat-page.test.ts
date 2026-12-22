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
  querySelector() {
    return undefined;
  }
  all(tag: string): Node[] {
    return this.children.flatMap((c) => [...(c.tag === tag ? [c] : []), ...c.all(tag)]);
  }
}

function page() {
  const byId: Record<string, Node> = {};
  const posted: { type: string; file?: string }[] = [];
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
    window: { addEventListener: (_: string, f: (e: object) => void) => (receive = f) }
  });
  const send = (data: object) => receive({ data });
  send({ type: "user", text: "What is this?" });
  const event = (e: object) => send({ type: "event", event: e });
  const say = (text: string) => event({ kind: "text", text });
  return { log: byId.log, button: (id: string) => byId[id], posted, send, event, say, script };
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
