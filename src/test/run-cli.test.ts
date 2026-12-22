import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { quietMessage, watchQuiet } from "../ai/quiet";
import { runCli } from "../ai/runCli";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "devtool-run-"));
const script = (name: string, body: string) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, body);
  return file;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const until = async (done: () => boolean) => {
  for (let i = 0; i < 100 && !done(); i++) await new Promise((r) => setTimeout(r, 100));
  return done();
};

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("Stop ends the programs the CLI started, not only the CLI", async () => {
  // Like a CLI installed as a script: the program doing the work is a child of what was launched.
  const parent = script(
    "parent.js",
    `const c = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
console.log(c.pid);
setInterval(() => {}, 1000);`
  );
  const abort = new AbortController();
  let out = "";
  const run = runCli(process.execPath, [parent], undefined, "", (t) => (out += t), abort.signal);
  const stopped = assert.rejects(run, { name: "AbortError" });
  assert.ok(await until(() => /\d+\s/.test(out)), "the child did not start");
  const pid = Number(out.trim());
  abort.abort();
  await stopped;
  assert.ok(await until(() => !alive(pid)), "the child is still running");
});

test("errors reach the caller and the log, without the prompt", async () => {
  const failing = script(
    "failing.js",
    `let p = ""; process.stdin.on("data", (d) => (p += d)).on("end", () => {
  console.error("request was: " + p.trim()); console.error(p.trim()); console.error("gateway unreachable"); process.exit(3); });`
  );
  const prompt = "please look at my private notes";
  const lines: string[] = [];
  let seen = "";
  await assert.rejects(
    runCli(
      process.execPath,
      [failing],
      undefined,
      prompt,
      () => undefined,
      new AbortController().signal,
      {},
      {
        log: (l) => lines.push(l),
        stderr: (s) => (seen = s)
      }
    ),
    /gateway unreachable/
  );
  const log = lines.join("\n");
  assert.match(log, /Running .*failing\.js/);
  assert.match(log, /Exited with code 3\.[\s\S]*gateway unreachable/);
  assert.match(seen, /gateway unreachable/);
  assert.doesNotMatch(seen + log, /^please look at my private notes$/m);
});

test("silence is reported once, and anything shown ends the wait", async () => {
  let told = 0;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await watchQuiet(
    10,
    () => told++,
    () => wait(60)
  );
  assert.equal(told, 1);
  await watchQuiet(
    30,
    () => told++,
    async (heard) => {
      heard();
      await wait(60);
    }
  );
  await assert.rejects(
    watchQuiet(
      10,
      () => told++,
      async () => Promise.reject(new Error("failed"))
    )
  );
  await wait(40);
  assert.equal(told, 1);
  assert.match(
    quietMessage("Claude Code", "ECONNREFUSED", 30),
    /Claude Code[\s\S]*devtool\.ai\.env[\s\S]*ECONNREFUSED/
  );
  assert.doesNotMatch(quietMessage("Claude Code", "", 30), /It reported/);
});

test("verbose reports the exact command, input, output and exit code, but no environment values", async () => {
  const echo = script(
    "echo.js",
    `process.stdin.on("data", (d) => process.stdout.write("got " + d)).on("end", () => console.error("note"));`
  );
  const seen: Record<string, string> = {};
  await runCli(
    process.execPath,
    [echo, "--flag"],
    undefined,
    "my request",
    () => undefined,
    new AbortController().signal,
    { API_KEY: "s3cret-value" },
    {
      raw: (part, text) => (seen[part] = (seen[part] ?? "") + text)
    }
  );
  assert.match(seen.command, /echo\.js"? "?--flag/);
  assert.match(seen.command, /environment added \(values hidden\): API_KEY/);
  assert.equal(seen.stdin, "my request");
  assert.equal(seen.stdout, "got my request");
  assert.match(seen.stderr, /note/);
  assert.equal(seen.exit, "exit code 0");
  assert.doesNotMatch(JSON.stringify(seen), /s3cret-value/);
});
