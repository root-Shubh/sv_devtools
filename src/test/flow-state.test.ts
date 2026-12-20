import { test } from "node:test";
import * as assert from "node:assert/strict";
import { gatherState } from "../flow/state";
import type { GitHubClient, JiraClient } from "../flow/clients";

const git = (map: Record<string, string | Error>) => async (args: string[]) => {
  const v = map[args.join(" ")];
  if (v === undefined) throw new Error("unexpected git " + args.join(" "));
  if (v instanceof Error) throw v;
  return v;
};

const gitMap = (branch: string) => ({
  "rev-parse --abbrev-ref HEAD": `${branch}\n`,
  "remote get-url origin": "https://github.com/o/r.git\n",
  "rev-list --left-right --count origin/develop...HEAD": "1\t3\n"
});

const gh = {
  findPr: async () => ({ number: 7 }),
  latestRun: async () => ({ name: "CI", conclusion: "success", url: "https://x" }),
  compareAhead: async (_o: string, _r: string, base: string) => (base === "qa" ? 5 : base === "staging" ? null : 0)
} as unknown as GitHubClient;
const jira = { getIssue: async (k: string) => ({ key: k, summary: "s" }) } as unknown as JiraClient;

test("gathers ticket, PR, CI, ahead/behind and the chain", async () => {
  const m = await gatherState({
    git: git(gitMap("feature-SVDEV-63")),
    github: gh,
    jira,
    jiraConfigured: true,
    label: "t"
  });
  assert.equal(m.key, "SVDEV-63");
  assert.equal(m.ticket?.summary, "s");
  assert.equal(m.pr?.number, 7);
  assert.deepEqual(m.aheadBehind, { ahead: 3, behind: 1 });
  assert.equal(m.chain?.steps[0].ahead, 5);
  assert.equal(m.chain?.steps[1].ahead, null);
  assert.deepEqual(m.errors, []);
});

test("protected branch has no PR lookup; light mode skips the chain", async () => {
  let prCalls = 0;
  const spy = { ...gh, findPr: async () => void prCalls++ } as unknown as GitHubClient;
  const m = await gatherState({
    git: git(gitMap("develop")),
    github: spy,
    jiraConfigured: false,
    label: "t",
    light: true
  });
  assert.equal(prCalls, 0);
  assert.equal(m.protectedBranch, true);
  assert.equal(m.chain, null);
});

test("missing tokens become notes, not errors; failures are collected", async () => {
  const m = await gatherState({ git: git(gitMap("feature-SVDEV-63")), jiraConfigured: false, label: "t" });
  assert.equal(m.errors.length, 0);
  assert.equal(m.notes.length, 2);
  const bad = {
    ...gh,
    findPr: async () => {
      throw new Error("boom");
    }
  } as unknown as GitHubClient;
  const m2 = await gatherState({
    git: git(gitMap("feature-SVDEV-63")),
    github: bad,
    jiraConfigured: false,
    label: "t"
  });
  assert.deepEqual(m2.errors, ["GitHub PR: boom"]);
});

test("git failure is reported", async () => {
  const m = await gatherState({
    git: git({ "rev-parse --abbrev-ref HEAD": new Error("not a repo") }),
    jiraConfigured: false,
    label: "t"
  });
  assert.deepEqual(m.errors, ["Git: not a repo"]);
});
