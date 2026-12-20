import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { cronChoice, cronField } from "../tools/developer/cronBuilder";
import { describeCron, parseCron } from "../tools/developer/utilities";
import { cronClientSource, CRON_HTML, CRON_PRESETS, CRON_DEFAULT } from "../workbench/cronBuilder";

test("each field the controls can show survives a round trip", () => {
  for (const [text, mode] of [
    ["*", "every"],
    ["*/15", "step"],
    ["1-5", "range"],
    ["0,30", "list"],
    ["7", "list"],
    ["1-10/2", "custom"],
    ["99", "custom"]
  ]) {
    const c = cronChoice(text, 0, 59);
    assert.equal(c.mode, mode, text);
    assert.equal(cronField(c), text);
  }
});

test("fields are written in order, and an empty choice means every", () => {
  assert.equal(cronField({ ...cronChoice("*", 0, 59), mode: "list", list: [30, 5] }), "5,30");
  assert.equal(cronField({ ...cronChoice("*", 0, 59), mode: "list", list: [] }), "*");
  assert.equal(cronField({ ...cronChoice("*", 0, 59), mode: "range", from: 9, to: 3 }), "3-9");
});

test("every preset and the default are valid expressions", () => {
  for (const [expr] of [...CRON_PRESETS, [CRON_DEFAULT]]) assert.equal(parseCron(expr).ok, true, expr);
});

test("the explanation mentions both day rules and reads steps in words", () => {
  assert.equal(describeCron("0 0 1 * 1"), "At minute 0 past hour 0, on day 1 of the month or on weekday(s) 1.");
  assert.equal(describeCron("*/5 * * * *"), "Every 5 minutes, every day.");
  assert.equal(describeCron("30 * * * *"), "At minute 30 past every hour, every day.");
});

test("the embedded builder script runs, and its elements are in the markup", () => {
  const context = vm.createContext({});
  vm.runInContext(cronClientSource(), context);
  assert.equal(vm.runInContext("cronField(cronChoice('*/5', 0, 59))", context), "*/5");
  for (const m of cronClientSource().matchAll(/\$\('(cron-[\w-]+)'\)/g))
    assert.ok(CRON_HTML.includes(`id="${m[1]}"`), m[1]);
});
