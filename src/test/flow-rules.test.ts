import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  assertCanCommit,
  buildCommitMessage,
  buildPrBody,
  buildPrTitle,
  buildPushArgs,
  featureBranchName,
  isProtectedBranch,
  nextInChain,
  parseBranch
} from "../flow/rules";
import { computePromotion } from "../flow/promotion";

test("parseBranch reads the Jira key from the owner's branch names", () => {
  assert.deepEqual(parseBranch("feature-SVDEV-63"), { key: "SVDEV-63", project: "SVDEV", number: 63 });
  assert.equal(parseBranch("feature/STEPW-7-crash-fix")?.key, "STEPW-7");
  assert.equal(parseBranch("bugfix-SVTOB-120")?.key, "SVTOB-120");
  assert.equal(parseBranch("refs/heads/feature-SVTLW-3")?.key, "SVTLW-3");
  assert.equal(parseBranch("SVDEV-9-quick")?.key, "SVDEV-9");
});

test("parseBranch returns null when there is no key", () => {
  for (const b of ["develop", "master", "feature-login", "feature-svdev-1", "feature-SVDEV-", "feature-SVDEV-12x", ""])
    assert.equal(parseBranch(b), null, b);
});

test("featureBranchName validates the key", () => {
  assert.equal(featureBranchName("SVDEV-63"), "feature-SVDEV-63");
  assert.throws(() => featureBranchName("svdev-63"));
  assert.throws(() => featureBranchName("SVDEV-63; rm -rf"));
});

test("protected branches are recognised in every spelling", () => {
  for (const b of [
    "master",
    "develop",
    "qa",
    "staging",
    "release",
    "origin/develop",
    "refs/heads/master",
    "refs/remotes/origin/qa"
  ])
    assert.equal(isProtectedBranch(b), true, b);
  for (const b of ["feature-SVDEV-1", "qa-fixes", "develop2", "release/1.0"])
    assert.equal(isProtectedBranch(b), false, b);
});

test("committing is refused on protected and detached branches", () => {
  for (const b of ["master", "develop", "qa", "staging", "release", "HEAD", ""])
    assert.throws(() => assertCanCommit(b), /./, b);
  assert.doesNotThrow(() => assertCanCommit("feature-SVDEV-63"));
});

test("pushing a protected branch is refused in code", () => {
  for (const b of ["master", "develop", "qa", "staging", "release", "origin/master", "refs/heads/develop"])
    assert.throws(() => buildPushArgs(b), /protected/, b);
});

test("push args reject unsafe names and build the exact command otherwise", () => {
  assert.deepEqual(buildPushArgs("feature-SVDEV-63"), ["push", "-u", "origin", "feature-SVDEV-63"]);
  for (const b of ["--force", "a:b", "a b", "a..b", "refs/heads/x", "x.lock", "", "HEAD", "a\\b"])
    assert.throws(() => buildPushArgs(b), /./, JSON.stringify(b));
});

test("buildCommitMessage follows the convention", () => {
  assert.equal(buildCommitMessage({ key: "SVDEV-63", summary: "add flow" }), "SVDEV-63 #comment add flow");
  assert.equal(
    buildCommitMessage({ key: "SVDEV-63", summary: "  add   flow\n", coAuthor: "Claude <noreply@anthropic.com>" }),
    "SVDEV-63 #comment add flow\n\nCo-Authored-By: Claude <noreply@anthropic.com>"
  );
  assert.equal(buildCommitMessage({ key: "SVDEV-63", summary: "x", coAuthor: "   " }), "SVDEV-63 #comment x");
});

test("buildCommitMessage rejects bad input", () => {
  assert.throws(() => buildCommitMessage({ key: "nope", summary: "x" }));
  assert.throws(() => buildCommitMessage({ key: "SVDEV-1", summary: "   " }));
  assert.throws(() => buildCommitMessage({ key: "SVDEV-1", summary: "x".repeat(101) }));
  assert.throws(() => buildCommitMessage({ key: "SVDEV-1", summary: "x", coAuthor: "a\nb" }));
});

test("PR title and body follow the owner's template", () => {
  assert.equal(buildPrTitle("SVDEV-63", " Dev Flow "), "SVDEV-63: Dev Flow");
  assert.throws(() => buildPrTitle("SVDEV-63", ""));
  const body = buildPrBody({
    key: "SVDEV-63",
    commits: ["SVDEV-63 #comment add clients", "SVDEV-63 #comment add view"],
    tested: "npm test",
    jiraUrl: "https://x.atlassian.net/"
  });
  assert.equal(
    body,
    [
      "## What changed",
      "- add clients",
      "- add view",
      "",
      "## How tested",
      "npm test",
      "",
      "## Jira",
      "[SVDEV-63](https://x.atlassian.net/browse/SVDEV-63)"
    ].join("\n")
  );
  const empty = buildPrBody({ key: "SVDEV-1", commits: [], footer: "footer" });
  assert.match(empty, /_Describe the change\._/);
  assert.match(empty, /_Describe how this was tested\._/);
  assert.ok(empty.endsWith("\n\nfooter"));
});

test("promotion chain: counts, next step and unknowns", () => {
  const c = computePromotion({ "develop>qa": 3, "qa>staging": 0, "staging>release": 2, "release>master": null });
  assert.deepEqual(
    c.steps.map((s) => [s.from, s.to, s.ahead]),
    [
      ["develop", "qa", 3],
      ["qa", "staging", 0],
      ["staging", "release", 2],
      ["release", "master", null]
    ]
  );
  assert.equal(c.next?.from, "develop");
  assert.equal(c.inSync, false);
  const synced = computePromotion({ "develop>qa": 0, "qa>staging": 0, "staging>release": 0, "release>master": 0 });
  assert.equal(synced.inSync, true);
  assert.equal(synced.next, null);
  assert.equal(computePromotion({}).inSync, false);
  assert.equal(computePromotion({ "develop>qa": -1 }).steps[0].ahead, null);
});

test("nextInChain", () => {
  assert.equal(nextInChain("develop"), "qa");
  assert.equal(nextInChain("release"), "master");
  assert.equal(nextInChain("master"), null);
  assert.equal(nextInChain("feature-x"), null);
});
