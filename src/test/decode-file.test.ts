import { test } from "node:test";
import * as assert from "node:assert/strict";
import { base64Bytes, base64Decode, fileTypeOf } from "../tools/encoding/base64";
import { runToolbox } from "../workbench/views";
import { suggestTools } from "../workbench/detect";

// A 1 x 1 PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("a Base64 image decodes to a file view instead of an error", () => {
  for (const input of [PNG, `data:image/png;base64,${PNG}`]) {
    const r = runToolbox("base64-decode", input);
    assert.ok(r.ok && r.view?.kind === "bytes", input.slice(0, 20));
    if (r.ok && r.view?.kind === "bytes") {
      assert.equal(r.view.ext, "png");
      assert.equal(r.view.image, true);
      assert.equal(r.view.size, Buffer.from(PNG, "base64").length);
      assert.match(r.view.hexDump, /^000000 {2}89 50 4e 47/);
      assert.equal(r.view.base64, PNG);
    }
  }
});

test("other binary data is offered as a file, and text stays text", () => {
  const unknown = runToolbox("base64-decode", Buffer.from([0, 255, 254, 1]).toString("base64"));
  assert.ok(unknown.ok && unknown.view?.kind === "bytes" && unknown.view.ext === "bin");
  const pdf = runToolbox("base64-decode", Buffer.from("%PDF-1.7\n").toString("base64"));
  assert.ok(pdf.ok && pdf.view?.kind === "bytes" && pdf.view.ext === "pdf" && !pdf.view.image);
  const text = runToolbox("base64-decode", Buffer.from("héllo").toString("base64"));
  assert.ok(text.ok && text.text === "héllo" && text.view?.kind === "chips");
  assert.equal(runToolbox("base64-decode", "not base64!").ok, false);
});

test("data URIs holding text decode, and file types need the whole signature", () => {
  assert.deepEqual(base64Decode("data:text/plain;base64,aGk="), { ok: true, text: "hi" });
  assert.equal(base64Bytes("***"), undefined);
  assert.equal(fileTypeOf(Buffer.from("RIFF1234WEBP"))?.ext, "webp");
  assert.equal(fileTypeOf(Buffer.from("RIFF1234WAVE"))?.ext, "wav");
  assert.equal(fileTypeOf(Buffer.from("BMW is a car")), undefined);
});

test("pasting a Base64 image suggests Base64 decode first", () => {
  for (const input of [PNG, `data:image/png;base64,${PNG}`]) {
    const [top] = suggestTools(input);
    assert.equal(top.toolId, "base64-decode");
    assert.match(top.reason, /PNG image/);
  }
});
