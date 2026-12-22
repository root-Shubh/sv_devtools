// A stand-in for `claude -p --input-format stream-json`, shaped like the real CLI's output (2.1.355): an init
// event for every message, a result after each, and an answer to an interrupt. A message's first word picks what it
// does. Each start and each line received are appended to fake.log beside the script.
import * as fs from "node:fs";
import * as path from "node:path";

const SCRIPT = `
const fs = require("fs"), path = require("path");
const log = (o) => fs.appendFileSync(path.join(__dirname, "fake.log"), JSON.stringify(o) + "\\n");
const argv = process.argv.slice(2);
const resume = argv.includes("--resume") ? argv[argv.indexOf("--resume") + 1] : undefined;
const session = resume || "session-" + process.pid + "-" + Date.now();
log({ start: process.pid, argv });
const out = (o) => process.stdout.write(JSON.stringify({ session_id: session, ...o }) + "\\n");
const say = (text) => out({ type: "assistant", message: { content: [{ type: "text", text }] } });
const result = (more) => out({ type: "result", subtype: "success", is_error: false, ...more });
const init = () => out({ type: "system", subtype: "init", model: "fake", permissionMode: "plan" });
if (resume === "gone-gone-gone") {
  process.stderr.write("No conversation found with session ID: " + resume + "\\n");
  out({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["No conversation found with session ID: " + resume] });
  process.exit(1);
}
let deaf = false;
// The first word of a message says what to do with it.
const is = (text, word) => text.split(" ")[0] === word;
const message = (text) => {
  process.stdout.write("Checking for updates...\\n");
  if (is(text, "never-starts")) return;
  init();
  if (is(text, "crash")) {
    process.stderr.write("gateway unreachable\\n");
    process.exit(3);
  }
  if (is(text, "hang")) {
    deaf = text.includes("deaf");
    return say("working");
  }
  if (is(text, "tool")) {
    const child = require("child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    log({ tool: child.pid });
    return out({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "wait" } }] } });
  }
  if (is(text, "ask")) return out({ type: "control_request", request_id: "q1", request: { subtype: "can_use_tool", tool_name: "Bash" } });
  say("echo: " + text);
  result();
  if (is(text, "background")) {
    // Something of the CLI's own, still going when the next message arrives.
    init();
    say("the background task ended");
  }
};
let pending = "", own = false;
process.stdin.setEncoding("utf8").on("data", (d) => {
  const lines = (pending + d).split("\\n");
  pending = lines.pop();
  for (const line of lines) {
    const m = JSON.parse(line);
    log({ received: m });
    if (m.type === "control_request" && !deaf) {
      out({ type: "control_response", response: { subtype: "success", request_id: m.request_id } });
      setTimeout(() => {
        say("late words of the stopped answer");
        result({ subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming" });
      }, 100);
    } else if (m.type === "control_response") {
      say("permission " + m.response.response.behavior);
      result();
    } else if (m.type === "user") {
      const text = m.message.content[0].text;
      if (own) result();
      own = is(text, "background");
      message(text);
    }
  }
});
`;

export interface FakeLog {
  start?: number;
  argv?: string[];
  tool?: number;
  received?: { type: string; message?: { content: { text: string }[] }; request?: { subtype: string } };
}

export function writeFakeClaude(dir: string) {
  const script = path.join(dir, "fake-claude.js");
  fs.writeFileSync(script, SCRIPT);
  const logFile = path.join(dir, "fake.log");
  const read = (): FakeLog[] =>
    fs.existsSync(logFile)
      ? fs
          .readFileSync(logFile, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as FakeLog)
      : [];
  return {
    script,
    starts: () => read().filter((e) => e.start !== undefined),
    tools: () => read().flatMap((e) => (e.tool ? [e.tool] : [])),
    texts: () => read().flatMap((e) => (e.received?.type === "user" ? [e.received.message!.content[0].text] : [])),
    received: () => read().flatMap((e) => (e.received ? [e.received] : [])),
    clear: () => fs.rmSync(logFile, { force: true })
  };
}

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export const until = async (done: () => boolean) => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((r) => setTimeout(r, 50));
  return done();
};
