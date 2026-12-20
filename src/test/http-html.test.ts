import { test } from "node:test";
import * as assert from "node:assert/strict";
import { buildHttpPanelHtml } from "../http/panelHtml";
import { buildPanelScript } from "../http/panelClient";
import { buildBodyView, prettyMarkup } from "../http/response";

const data = {
  methods: ["GET", "POST"],
  targets: [{ id: "curl", label: "cURL" }],
  maxBytes: 5 * 1024 * 1024
};

test("panel HTML has a strict CSP: nothing remote, scripts and styles only by nonce", () => {
  const html = buildHttpPanelHtml({ nonce: "NONCE123", cspSource: "vscode-resource:", data });
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'nonce-NONCE123'/);
  assert.match(csp, /style-src vscode-resource: 'nonce-NONCE123'/);
  assert.match(csp, /img-src data:/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|connect-src|frame-src|https?:/);
  // Every inline script and style carries the nonce.
  for (const tag of html.match(/<(script|style)\b[^>]*>/g) ?? []) assert.match(tag, /nonce="NONCE123"/);
});

test("the page loads nothing from the network", () => {
  const html = buildHttpPanelHtml({ nonce: "n", cspSource: "x:", data });
  assert.doesNotMatch(html, /\sstyle=/i); // inline style attributes are blocked by the CSP
  assert.doesNotMatch(html, /<(link|iframe|object|embed)\b/i);
  assert.doesNotMatch(html, /\b(src|href)=["']https?:/i);
});

test("the client script never uses innerHTML or other string-to-code sinks", () => {
  const script = buildPanelScript(data);
  for (const sink of [
    "innerHTML",
    "outerHTML",
    "insertAdjacentHTML",
    "document.write",
    "eval(",
    "new Function",
    "srcdoc"
  ]) {
    assert.ok(!script.includes(sink), sink);
  }
  assert.match(script, /textContent/);
});

test("data embedded in the script cannot close the script tag", () => {
  const evil = { ...data, targets: [{ id: "x", label: "</script><script>alert(1)</script><!--" }] };
  const html = buildHttpPanelHtml({ nonce: "n", cspSource: "x:", data: evil });
  assert.equal((html.match(/<\/script>/g) ?? []).length, 1);
  assert.ok(!html.includes("<script>alert(1)"));
});

test("response bodies are classified as text, never as markup to run", () => {
  const page = "<html><body><script>alert(1)</script><img src=x onerror=alert(2)></body></html>";
  const view = buildBodyView(Buffer.from(page), "text/html; charset=utf-8", false);
  assert.equal(view.kind, "text");
  if (view.kind === "text") {
    assert.equal(view.lang, "html");
    assert.equal(view.text, page); // untouched: the panel renders it with textContent
  }
});

test("images use an allow-listed data URI; SVG is shown as text", () => {
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const view = buildBodyView(png, "image/png", false);
  assert.equal(view.kind, "image");
  if (view.kind === "image") assert.match(view.dataUri, /^data:image\/png;base64,/);
  const svg = buildBodyView(Buffer.from('<svg onload="alert(1)"></svg>'), "image/svg+xml", false);
  assert.notEqual(svg.kind, "image");
  assert.equal(buildBodyView(png, "image/png", true).kind, "binary"); // a cut-off image is not previewed
});

test("body views: JSON, XML pretty-printing, binary, empty, charset", () => {
  const json = buildBodyView(Buffer.from('{"a":[1,2]}'), "application/json", false);
  assert.equal(json.kind, "json");
  const notJson = buildBodyView(Buffer.from('{"a":'), "application/json", true);
  assert.equal(notJson.kind, "text");
  assert.equal(buildBodyView(Buffer.alloc(0), "text/plain", false).kind, "empty");
  assert.equal(buildBodyView(Buffer.from([0, 1, 2, 3]), "application/octet-stream", false).kind, "binary");
  const xml = buildBodyView(Buffer.from("<a><b>1</b><c/></a>"), "application/xml", false);
  assert.equal(xml.kind === "text" ? xml.pretty : "", "<a>\n  <b>\n    1\n  </b>\n  <c/>\n</a>");
  const latin = buildBodyView(Buffer.from([0x63, 0x61, 0x66, 0xe9]), "text/plain; charset=iso-8859-1", false);
  assert.equal(latin.kind === "text" ? latin.text : "", "café");
});

test("HTML pretty printer handles void elements and keeps script text", () => {
  const out = prettyMarkup("<div><br><p>hi</p><script>if (a<b) {}</script></div>", true);
  assert.equal(
    out,
    ["<div>", "  <br>", "  <p>", "    hi", "  </p>", "  <script>", "    if (a<b) {}", "  </script>", "</div>"].join(
      "\n"
    )
  );
});
