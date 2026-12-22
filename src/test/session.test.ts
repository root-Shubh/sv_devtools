import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { createParser } from "../ai/events";
import { ClaudeSession, Launch, SessionNotFound, SessionOptions } from "../ai/session";
import { Traffic, TrafficEntry } from "../ai/traffic";
import { alive, until, writeFakeClaude } from "./fakeClaude";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-session-"));
const fake = writeFakeClaude(dir);
const sessions: ClaudeSession[] = [];
const launch: Launch = { executable: process.execPath, args: [fake.script, "--permission-mode", "plan"] };

test.beforeEach(() => fake.clear());
test.after(async () => {
  await Promise.all(sessions.map((s) => s.end()));
  fs.rmSync(dir, { recursive: true, force: true });
});

function session(options: SessionOptions = {}) {
  const s = new ClaudeSession(options);
  sessions.push(s);
  return s;
}

// Sends a message and collects what it was answered with.
function ask(s: ClaudeSession, text: string, spec: Launch = launch) {
  const abort = new AbortController();
  const parser = createParser("claude");
  const lines: string[] = [];
  const answer: string[] = [];
  const traffic = new Traffic();
  const entries: TrafficEntry[] = [];
  const done = s.send(spec, {
    text,
    signal: abort.signal,
    onLine: (line) => {
      lines.push(line);
      for (const e of parser.push(`${line}\n`)) if (e.kind === "text") answer.push(e.text.trim());
    },
    watch: { raw: (part, chunk, repeat) => entries.push(...traffic.push(part, chunk, repeat)) }
  });
  return { done, abort, lines, answer, entries };
}
const kinds = (entries: TrafficEntry[]) => entries.map((e) => e.kind);

test("one process answers every message, with one session id and one start", async () => {
  const ids: (string | undefined)[] = [];
  const s = session({ onSessionId: (id) => ids.push(id) });
  const first = ask(s, "one");
  await first.done;
  const second = ask(s, "two");
  await second.done;
  assert.equal(fake.starts().length, 1);
  assert.deepEqual(fake.texts(), ["one", "two"]);
  assert.deepEqual(ids, [s.sessionId]);
  const argv = fake.starts()[0].argv!;
  assert.equal(argv[argv.indexOf("--input-format") + 1], "stream-json");
  assert.ok(!argv.includes("--resume"));
  assert.deepEqual(second.answer, ["echo: two"]);
  // The CLI reports init for every message; only the first is shown as one.
  assert.equal(kinds([...first.entries, ...second.entries]).filter((k) => k === "init").length, 1);
  assert.ok(kinds(second.entries).includes("turn"));
});

test("lines that are not events stay out of the answer", async () => {
  const turn = ask(session(), "hello");
  await turn.done;
  assert.ok(turn.lines.every((l) => l.startsWith("{")));
  assert.deepEqual(turn.answer, ["echo: hello"]);
  assert.ok(
    turn.entries.some((e) => e.summary === "Checking for updates..."),
    "verbose still shows it"
  );
});

test("a process that was killed is replaced and the session resumed", async () => {
  const s = session();
  await ask(s, "one").done;
  const id = s.sessionId;
  process.kill(fake.starts()[0].start!);
  assert.ok(await until(() => !s.running));
  await ask(s, "two").done;
  const argv = fake.starts()[1].argv!;
  assert.equal(argv[argv.indexOf("--resume") + 1], id);
  assert.equal(s.sessionId, id);
});

test("changing the mode restarts the CLI with it and keeps the conversation", async () => {
  const s = session();
  await ask(s, "one").done;
  const first = fake.starts()[0].start!;
  await ask(s, "two", { ...launch, args: [fake.script, "--permission-mode", "acceptEdits"] }).done;
  const argv = fake.starts()[1].argv!;
  assert.equal(argv[argv.indexOf("--permission-mode") + 1], "acceptEdits");
  assert.equal(argv[argv.indexOf("--resume") + 1], s.sessionId);
  assert.ok(await until(() => !alive(first)));
  // So does a change to a config file the CLI only reads when it starts.
  await ask(s, "three", { ...launch, args: [fake.script, "--permission-mode", "acceptEdits"], extra: "new" }).done;
  assert.equal(fake.starts().length, 3);
});

test("Stop interrupts the answer and the same process takes the next message", async () => {
  const s = session();
  const turn = ask(s, "hang");
  assert.ok(await until(() => turn.answer.length > 0));
  turn.abort.abort();
  await assert.rejects(turn.done, { name: "AbortError" });
  const next = ask(s, "after");
  await next.done;
  assert.equal(fake.starts().length, 1);
  assert.deepEqual(next.answer, ["echo: after"]);
  assert.ok(fake.received().some((m) => m.request?.subtype === "interrupt"));
});

test("Stop while a tool is running ends everything it started, and the session is resumed", async () => {
  const s = session();
  const turn = ask(s, "tool");
  assert.ok(await until(() => turn.lines.some((l) => l.includes("tool_use"))));
  const id = s.sessionId;
  turn.abort.abort();
  await assert.rejects(turn.done, { name: "AbortError" });
  assert.ok(await until(() => !alive(fake.tools()[0]) && !alive(fake.starts()[0].start!)));
  await ask(s, "again").done;
  assert.equal(fake.starts()[1].argv!.at(-1), id);
});

test("a CLI that ignores Stop, or has not started on the message, is ended", async () => {
  const s = session({ graceMs: 200 });
  const deaf = ask(s, "hang deaf");
  assert.ok(await until(() => deaf.answer.length > 0));
  deaf.abort.abort();
  await assert.rejects(deaf.done, { name: "AbortError" });
  assert.ok(await until(() => !alive(fake.starts()[0].start!)));
  const silent = ask(s, "never-starts");
  assert.ok(await until(() => fake.texts().length === 2));
  silent.abort.abort();
  await assert.rejects(silent.done, { name: "AbortError" });
  assert.ok(await until(() => !alive(fake.starts()[1].start!)));
  await ask(s, "ok").done;
  assert.equal(fake.starts().length, 3);
});

test("end keeps the session id, reset forgets it, and resume picks another", async () => {
  const s = session();
  await ask(s, "one").done;
  const id = s.sessionId;
  const pid = fake.starts()[0].start!;
  await s.end();
  assert.ok(!alive(pid) && !s.running);
  assert.equal(s.sessionId, id);
  s.reset();
  assert.equal(s.sessionId, undefined);
  await ask(s, "two").done;
  assert.ok(!fake.starts()[1].argv!.includes("--resume"));
  s.resume("another-session");
  await ask(s, "three").done;
  assert.equal(fake.starts()[2].argv!.at(-1), "another-session");
  assert.throws(() => s.resume('x" & calc'));
});

test("dispose has ended the process when it returns", async () => {
  const s = session();
  await ask(s, "one").done;
  const pid = fake.starts()[0].start!;
  s.dispose();
  assert.ok(await until(() => !alive(pid)));
});

test("a saved session that no longer exists is reported and forgotten", async () => {
  const ids: (string | undefined)[] = [];
  const s = session({ sessionId: "gone-gone-gone", onSessionId: (id) => ids.push(id) });
  const turn = ask(s, "hello");
  await assert.rejects(turn.done, SessionNotFound);
  assert.equal(s.sessionId, undefined);
  assert.deepEqual(ids, [undefined]);
  assert.deepEqual(turn.lines, []);
  await ask(s, "hello").done;
  assert.ok(s.sessionId);
});

test("a question from the CLI is turned down instead of left waiting", async () => {
  const turn = ask(session(), "ask");
  await turn.done;
  assert.deepEqual(turn.answer, ["permission deny"]);
});

test("output of the CLI's own is not taken for the next answer", async () => {
  const s = session();
  const first = ask(s, "background");
  await first.done;
  await new Promise((r) => setTimeout(r, 200));
  const next = ask(s, "next");
  await next.done;
  assert.deepEqual(first.answer, ["echo: background"]);
  assert.deepEqual(next.answer, ["echo: next"]);
});

test("a CLI that fails says why", async () => {
  await assert.rejects(ask(session(), "crash").done, /gateway unreachable/);
});
