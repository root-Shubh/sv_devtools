import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { wheelAt, wheelPoint, squareAt, pixelAt } from "../lab/picker";
import { hsvaToHex, hexToHsva } from "../lab/color";
import { pickerClientSource } from "../lab/pickerClient";
import { PICKER_HTML } from "../lab/pickerHtml";
import { buildLabView } from "../lab/views";

test("hex and HSV round trip, with and without opacity", () => {
  for (const hex of ["#1f6feb", "#000000", "#ffffff", "#ff000080", "#7fffd4"]) {
    assert.equal(hsvaToHex(hexToHsva(hex)!), hex);
  }
  assert.equal(hexToHsva("tomato"), undefined);
});

test("grey keeps the previous hue and black keeps the previous saturation", () => {
  const previous = { h: 210, s: 0.5, v: 0.5, a: 1 };
  assert.equal(hexToHsva("#808080", previous)!.h, 210);
  assert.equal(hexToHsva("#000000", previous)!.s, 0.5);
});

test("wheel points map to hue and saturation and back", () => {
  assert.deepEqual(wheelAt(100, 50, 100), { h: 0, s: 1 });
  assert.deepEqual(wheelAt(50, 100, 100), { h: 90, s: 1 });
  assert.equal(wheelAt(50, 50, 100).s, 0);
  assert.equal(wheelAt(500, 50, 100).s, 1); // outside is pulled to the edge
  const p = wheelPoint(210, 0.6, 200);
  const back = wheelAt(p.x, p.y, 200);
  assert.ok(Math.abs(back.h - 210) < 1e-9 && Math.abs(back.s - 0.6) < 1e-9);
});

test("gradient square and image points are clamped to their area", () => {
  assert.deepEqual(squareAt(0, 0, 200, 100), { s: 0, v: 1 });
  assert.deepEqual(squareAt(300, 300, 200, 100), { s: 1, v: 0 });
  assert.deepEqual(pixelAt(50, 25, 100, 50, 400, 200), { x: 200, y: 100 });
  assert.deepEqual(pixelAt(100, -3, 100, 50, 400, 200), { x: 399, y: 0 });
});

test("the embedded picker script runs on its own", () => {
  const context = vm.createContext({});
  vm.runInContext(pickerClientSource(), context);
  assert.equal(vm.runInContext("hsvaToHex(hexToHsva('#1f6feb80'))", context), "#1f6feb80");
  assert.equal(vm.runInContext("wheelPoint(0, 1, 100).x", context), 100);
});

test("every element the picker script looks up is in its markup", () => {
  const ids = new Set([...pickerClientSource().matchAll(/\$\('(pk-[\w-]+)'\)/g)].map((m) => m[1]));
  for (const id of ids) {
    if (id.endsWith("-")) continue; // built from a mode name
    assert.ok(PICKER_HTML.includes(`id="${id}"`), id);
  }
  for (const m of ["wheel", "gradient", "image"]) {
    assert.ok(PICKER_HTML.includes(`id="pk-tab-${m}"`) && PICKER_HTML.includes(`id="pk-mode-${m}"`), m);
  }
});

test("the Color view reports the background it tested against", () => {
  const v = buildLabView("color", "#1f6feb", "red");
  assert.equal(v?.kind === "color" && v.background, "#ff0000");
});
