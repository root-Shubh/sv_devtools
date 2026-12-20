import { test } from "node:test";
import * as assert from "node:assert/strict";
import {
  TOOL_VIEWS,
  describeTools,
  fuzzyScore,
  optionDefaults,
  rankTools,
  relativeTime,
  viewSpecFor
} from "../workbench/registry";
import { TRANSFORMS } from "../workbench/transforms";

test("every registered view belongs to a real transform", () => {
  const ids = new Set(TRANSFORMS.map((t) => t.id));
  for (const id of Object.keys(TOOL_VIEWS)) assert.ok(ids.has(id), `${id} is not a transform`);
});

test("tools without a declaration fall back to the generic text view", () => {
  assert.deepEqual(viewSpecFor("sort-lines"), { result: "text" });
  assert.deepEqual(viewSpecFor("no-such-tool"), { result: "text" });
});

test("describeTools covers every transform and keeps its input labels", () => {
  const described = describeTools();
  assert.equal(described.length, TRANSFORMS.length);
  const jwt = described.find((t) => t.id === "jwt-decode");
  assert.equal(jwt?.result, "jwt");
  const diff = described.find((t) => t.id === "text-compare");
  assert.equal(diff?.result, "diff");
  assert.equal(diff?.extra, "Changed text");
});

test("the purpose-built views the Toolbox promises are all declared", () => {
  const kinds = new Set(Object.values(TOOL_VIEWS).map((v) => v.result));
  for (const kind of ["json", "jwt", "diff", "jsondiff", "timestamp", "chips"])
    assert.ok(kinds.has(kind as never), kind);
});

test("option defaults come from the declaration", () => {
  assert.deepEqual(optionDefaults("json-format"), { indent: "2" });
  assert.deepEqual(optionDefaults("text-compare"), { ignoreWhitespace: false, ignoreCase: false });
  assert.deepEqual(optionDefaults("uppercase"), {});
});

test("fuzzyScore needs the letters in order and ignores case", () => {
  assert.equal(fuzzyScore("zz", "JSON format"), -1);
  assert.equal(fuzzyScore("jf", "JSON format") > 0, true);
  assert.equal(fuzzyScore("fj", "JSON format"), -1);
  assert.equal(fuzzyScore("", "anything"), 0);
});

test("fuzzyScore prefers prefixes, word starts and contiguous hits", () => {
  assert.ok(fuzzyScore("json", "JSON format") > fuzzyScore("json", "Escape as JSON string"));
  assert.ok(fuzzyScore("jf", "JSON format") > fuzzyScore("jf", "Unjumbled safe"));
  assert.ok(fuzzyScore("base", "Base64 encode") > fuzzyScore("bse", "Base64 encode"));
});

const sample = [
  { id: "json-format", label: "JSON format", group: "Format" },
  { id: "json-minify", label: "JSON minify", group: "Format" },
  { id: "jwt-decode", label: "JWT decode", group: "Inspect" },
  { id: "sha256", label: "SHA-256", group: "Hash" },
  { id: "uuid", label: "UUID v4", group: "Generate" }
];

test("an empty query lists favourites, then recent, then the rest", () => {
  const out = rankTools(sample, "", ["uuid"], ["sha256", "uuid", "ghost"]);
  assert.deepEqual(
    out.map((r) => [r.tool.id, r.section]),
    [
      ["uuid", "Favourites"],
      ["sha256", "Recent"],
      ["json-format", "All tools"],
      ["json-minify", "All tools"],
      ["jwt-decode", "All tools"]
    ]
  );
});

test("a query keeps only matches, best first", () => {
  const out = rankTools(sample, "jwt", [], []);
  assert.deepEqual(
    out.map((r) => r.tool.id),
    ["jwt-decode"]
  );
  const json = rankTools(sample, "json", [], []).map((r) => r.tool.id);
  assert.deepEqual(json, ["json-format", "json-minify"]);
});

test("favourites and recent tools break ties in the ranking", () => {
  assert.equal(rankTools(sample, "json", ["json-minify"], [])[0].tool.id, "json-minify");
  assert.equal(rankTools(sample, "json", [], ["json-minify"])[0].tool.id, "json-minify");
});

test("a query can match the group name", () => {
  const out = rankTools(sample, "hash", [], []).map((r) => r.tool.id);
  assert.ok(out.includes("sha256"));
});

test("no match gives an empty list", () => {
  assert.deepEqual(rankTools(sample, "qqqq", [], []), []);
});

test("relativeTime words", () => {
  const now = 1_000_000_000_000;
  assert.equal(relativeTime(now + 2000, now), "just now");
  assert.equal(relativeTime(now + 5 * 3600_000 + 1000, now), "in 5 hours");
  assert.equal(relativeTime(now - 3 * 86400_000, now), "3 days ago");
  assert.equal(relativeTime(now - 61_000, now), "1 minute ago");
  assert.equal(relativeTime(now + 400 * 86400_000, now), "in 1 year");
});
