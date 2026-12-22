import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildFlowHtml, esc, FLOW_COMMANDS, renderFlowBody } from "../flow/html";
import { computePromotion } from "../flow/promotion";
import type { FlowViewModel } from "../flow/types";

const base = (over: Partial<FlowViewModel> = {}): FlowViewModel => ({
  provider: "github",
  providerSetting: "auto",
  repo: { owner: "o", name: "r" },
  branch: "feature-SVDEV-63",
  protectedBranch: false,
  key: "SVDEV-63",
  ticket: {
    key: "SVDEV-63",
    summary: "Dev Flow",
    status: "In Progress",
    statusCategory: "indeterminate",
    assignee: "Shubh",
    url: "https://x.atlassian.net/browse/SVDEV-63"
  },
  pr: {
    number: 7,
    title: "SVDEV-63: x",
    url: "https://github.com/o/r/pull/7",
    state: "open",
    sha: "a",
    mergeable: "clean",
    review: "approved",
    checks: [
      { name: "build (ubuntu)", state: "success" },
      { name: "build (windows)", state: "failure" },
      { name: "build (macos)", state: "pending" }
    ],
    checksOverall: "failure"
  },
  aheadBehind: { ahead: 3, behind: 1 },
  lastRun: { name: "CI", conclusion: "success", url: "https://github.com/o/r/actions/runs/1" },
  chain: computePromotion({ "develop>qa": 3, "qa>staging": 0, "staging>release": null, "release>master": 25 }),
  notes: [],
  errors: [],
  updatedLabel: "10:00:00 UTC",
  ...over
});

test("esc escapes the five HTML characters", () => {
  assert.equal(esc(`<a href="x" onclick='y'>&</a>`), "&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  assert.equal(esc(null), "");
});

test("hostile ticket, PR, check and branch text is escaped everywhere", () => {
  const evil = `<img src=x onerror=alert(1)>`;
  const html = renderFlowBody(
    base({
      branch: evil,
      ticket: { ...base().ticket!, summary: evil, assignee: evil, status: evil },
      pr: { ...base().pr!, title: evil, checks: [{ name: evil, state: "success" }], mergeable: evil },
      lastRun: { name: evil, conclusion: "success", url: `javascript:alert(1)` },
      notes: [evil],
      errors: [evil],
      updatedLabel: evil
    })
  );
  assert.ok(!html.includes("<img"), "raw tag leaked");
  assert.ok(!html.includes("javascript:"));
  assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("only https links are rendered as anchors", () => {
  const html = renderFlowBody(base({ pr: { ...base().pr!, url: "javascript:alert(1)" } }));
  assert.ok(!/href="javascript/.test(html));
  assert.ok(/href="https:\/\/github.com\/o\/r\/pull\/7"/.test(renderFlowBody(base())));
});

test("every state carries an icon and a word, not colour alone", () => {
  const html = renderFlowBody(base());
  for (const word of ["passed", "failed", "running"]) assert.ok(html.includes(word), word);
  assert.match(html, /in sync/);
  assert.match(html, /3 commits to promote/);
  assert.match(html, /unknown/);
  assert.match(html, /<span class="chip">next<\/span>/);
});

test("promotion chain lists all five branches in order, with bars capped", () => {
  const html = renderFlowBody(base());
  const order = ["develop", "qa", "staging", "release", "master"].map((b) =>
    html.indexOf(`<span class="bname">${b}</span>`)
  );
  assert.ok(
    order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1])),
    order.join()
  );
  assert.match(html, /fill w20/);
  assert.ok(!/style="/.test(html), "inline styles are blocked by the CSP");
});

test("empty and degraded models render", () => {
  const html = renderFlowBody(
    base({
      repo: null,
      key: null,
      ticket: null,
      pr: null,
      aheadBehind: null,
      lastRun: null,
      chain: null,
      branch: "develop",
      protectedBranch: true
    })
  );
  assert.match(html, /No GitHub repository/);
  assert.match(html, /protected branch/);
  assert.match(html, /no Jira key/);
});

test("page shell: strict CSP with nonce, no remote sources, only whitelisted commands", () => {
  const html = buildFlowHtml({ nonce: "abc123==", cspSource: "vscode-webview://x", model: base() });
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
  assert.match(csp, /default-src &#39;none&#39;/);
  assert.match(csp, /script-src &#39;nonce-abc123==&#39;/);
  assert.match(csp, /style-src &#39;nonce-abc123==&#39;/);
  assert.ok(!/unsafe-inline|unsafe-eval|https?:\/\//.test(csp));
  assert.equal((html.match(/<script/g) ?? []).length, 1);
  assert.ok(html.includes(`<script nonce="abc123==">`));
  assert.ok(html.includes(`<style nonce="abc123==">`));
  const cmds = [...html.matchAll(/data-cmd="(\w+)"/g)].map((m) => m[1]);
  for (const c of cmds) assert.ok((FLOW_COMMANDS as readonly string[]).includes(c), c);
  assert.ok(!/ on\w+=/i.test(html.replace(/<script[\s\S]*?<\/script>/, "")), "inline handlers");
});

test("forced-colors and reduced-motion are handled", () => {
  const html = buildFlowHtml({ nonce: "n", cspSource: "x" });
  assert.match(html, /forced-colors:active/);
  assert.match(html, /prefers-reduced-motion/);
});
