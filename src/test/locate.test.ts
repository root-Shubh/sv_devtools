import { test } from "node:test";
import * as assert from "node:assert/strict";
import { commandFor, expandPath, knownDirs, locate, LocateEnv } from "../ai/locate";

const env = (platform: NodeJS.Platform, files: string[], vars: Record<string, string> = {}): LocateEnv => ({
  platform,
  env: vars,
  home: platform === "win32" ? "C:\\Users\\me" : "/home/me",
  exists: (f) => files.includes(f)
});

test("settings paths expand ~, the workspace folder and environment variables", () => {
  const e = env("linux", [], { TOOLS: "/opt/tools" });
  assert.equal(expandPath("~/bin/claude", e), "/home/me/bin/claude");
  assert.equal(expandPath("${workspaceFolder}/x", e, "/work"), "/work/x");
  assert.equal(expandPath("${env:TOOLS}/a", e), "/opt/tools/a");
  assert.equal(expandPath("${env:MISSING}/a", e), "/a");
});

test("a program is found on the PATH first, then in the usual folders", () => {
  const onPath = env("linux", ["/usr/bin/ssh", "/home/me/.local/bin/ssh"], { PATH: "/bin:/usr/bin" });
  assert.deepEqual(locate("ssh", onPath), { path: "/usr/bin/ssh", source: "path" });
  const shortPath = env("darwin", ["/opt/homebrew/bin/claude"], { PATH: "/usr/bin" });
  assert.deepEqual(locate("claude", shortPath), { path: "/opt/homebrew/bin/claude", source: "known" });
  assert.equal(locate("claude", env("linux", [], { PATH: "/usr/bin" })), undefined);
});

test("a configured full path must exist, and a configured name is searched like any program", () => {
  const e = env("linux", ["/x/my-claude", "/usr/bin/other"], { PATH: "/usr/bin" });
  assert.deepEqual(locate("claude", e, "/x/my-claude"), { path: "/x/my-claude", source: "setting" });
  assert.equal(locate("claude", e, "/x/missing"), undefined);
  assert.equal(locate("claude", e, "other")?.path, "/usr/bin/other");
});

test("on Windows the usual executable extensions are tried, and OpenSSH and Git are searched", () => {
  const files = ["C:\\Windows\\System32\\OpenSSH\\ssh.exe", "C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd"];
  const e = env("win32", files, {
    Path: "C:\\Windows",
    SystemRoot: "C:\\Windows",
    APPDATA: "C:\\Users\\me\\AppData\\Roaming"
  });
  assert.equal(locate("ssh", e)?.path, files[0]);
  assert.equal(locate("claude", e)?.path, files[1]);
  assert.ok(knownDirs(e).some((d) => d.endsWith("Git\\usr\\bin")));
});

test("the bare name is used when the PATH finds the program and nothing was configured", () => {
  assert.equal(commandFor("ssh", { path: "/usr/bin/ssh", source: "path" }), "ssh");
  assert.equal(commandFor("ssh", { path: "/opt/ssh", source: "known" }), "/opt/ssh");
  assert.equal(commandFor("ssh", { path: "/usr/bin/plink", source: "path" }, "plink"), "/usr/bin/plink");
});

test("on Windows npm's extensionless shell script is passed over for the .cmd file", () => {
  const npm = "C:\\Users\\me\\AppData\\Roaming\\npm";
  const e = env("win32", [`${npm}\\codex`, `${npm}\\codex.cmd`], { Path: npm });
  assert.equal(locate("codex", e)?.path, `${npm}\\codex.cmd`);
  assert.equal(locate("claude", e, "codex")?.path, `${npm}\\codex.cmd`);
  const shortPath = env("win32", [`${npm}\\codex`, `${npm}\\codex.cmd`], {
    Path: "C:\\Windows",
    APPDATA: "C:\\Users\\me\\AppData\\Roaming"
  });
  assert.deepEqual(locate("codex", shortPath), { path: `${npm}\\codex.cmd`, source: "known" });
});
