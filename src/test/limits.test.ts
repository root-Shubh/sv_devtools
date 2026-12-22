import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { quietMessage, watchQuiet } from "../ai/quiet";
import { buildCommitMessage, commitSubjectText, featureBranchName, nextInChain, parseBranch } from "../flow/rules";
import { assertCanCommit, buildPushArgs } from "../flow/rules";
import { emptyRequest } from "../http/types";
import { configureLimits, limit, NUMBERS, rule, RULES } from "../limits";

const settings = (values: Record<string, unknown>) => {
  const warnings: string[] = [];
  configureLimits(
    (key) => values[key],
    (message) => warnings.push(message)
  );
  return warnings;
};
test.afterEach(() => void settings({}));

test("every setting is in package.json with the same default", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "package.json"), "utf8"));
  const props = [pkg.contributes.configuration].flat()[0].properties;
  for (const [key, spec] of [...Object.entries(NUMBERS), ...Object.entries(RULES)]) {
    assert.deepEqual(props[`devtool.${key}`]?.default, spec.default, key);
  }
});

test("a value is used at once, and a bad one falls back with one warning", () => {
  assert.equal(limit("ai.quietSeconds"), 30);
  settings({ "ai.quietSeconds": 90, "http.timeoutSeconds": 5 });
  assert.equal(limit("ai.quietSeconds"), 90);
  assert.equal(emptyRequest().options.timeoutMs, 5000);
  const warnings = settings({ "ai.quietSeconds": "soon", "flow.promotionChain": ["only"] });
  assert.equal(limit("ai.quietSeconds"), 30);
  assert.equal(limit("ai.quietSeconds"), 30);
  assert.deepEqual(rule("flow.promotionChain"), RULES["flow.promotionChain"].default);
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /devtool\.ai\.quietSeconds must be a number from 0 to 3600/);
});

test("the workflow follows the person's own rules", () => {
  settings({
    "flow.baseBranch": "main",
    "flow.protectedBranches": ["prod"],
    "flow.promotionChain": ["main", "prod"],
    "flow.branchFormat": "task/{key}",
    "flow.commitFormat": "[{key}] {summary}"
  });
  assert.equal(featureBranchName("AB-1"), "task/AB-1");
  assert.equal(parseBranch("task/AB-1")?.key, "AB-1");
  assert.equal(buildCommitMessage({ key: "AB-1", summary: "do $& it" }), "[AB-1] do $& it");
  assert.equal(commitSubjectText("[AB-1] do it"), "do it");
  assert.equal(nextInChain("main"), "prod");
  assert.throws(() => assertCanCommit("main"), /protected/);
  assert.throws(() => buildPushArgs("prod"), /protected/);
  assert.doesNotThrow(() => assertCanCommit("develop"));
});

test("the usual rules apply when nothing is set", () => {
  assert.equal(featureBranchName("AB-1"), "feature-AB-1");
  assert.equal(commitSubjectText("AB-1 #comment do it"), "do it");
  assert.throws(() => buildPushArgs("develop"), /protected/);
});

test("the silence notice can be turned off and names its own time", async () => {
  let called = false;
  await watchQuiet(
    0,
    () => (called = true),
    () => new Promise((r) => setTimeout(r, 20))
  );
  assert.equal(called, false);
  assert.match(quietMessage("A", "", 90), /after 90 seconds/);
});
