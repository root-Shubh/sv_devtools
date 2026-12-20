import { test } from "node:test";
import * as assert from "node:assert/strict";
import { Clock, Poller } from "../flow/poller";

class FakeClock implements Clock {
  now = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  private id = 0;
  setTimeout(fn: () => void, ms: number): unknown {
    this.timers.set(++this.id, { at: this.now + ms, fn });
    return this.id;
  }
  clearTimeout(h: unknown): void {
    this.timers.delete(h as number);
  }
  get pending(): number[] {
    return [...this.timers.values()].map((t) => t.at - this.now);
  }
  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (const [id, t] of [...this.timers]) {
      if (t.at <= this.now) {
        this.timers.delete(id);
        t.fn();
      }
    }
    for (let i = 0; i < 5; i++) await Promise.resolve();
  }
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

test("runs immediately, then at the interval", async () => {
  const clock = new FakeClock();
  let runs = 0;
  const p = new Poller({ intervalMs: 60_000, clock, run: async () => void runs++ });
  p.start();
  await flush();
  assert.equal(runs, 1);
  assert.deepEqual(clock.pending, [60_000]);
  await clock.advance(60_000);
  assert.equal(runs, 2);
  p.stop();
  assert.deepEqual(clock.pending, []);
});

test("backs off exponentially on errors, caps, and resets on success", async () => {
  const clock = new FakeClock();
  let fail = true;
  const p = new Poller({
    intervalMs: 60_000,
    maxBackoffMs: 300_000,
    clock,
    run: async () => {
      if (fail) throw new Error("x");
    }
  });
  p.start();
  await flush();
  assert.deepEqual(clock.pending, [120_000]);
  await clock.advance(120_000);
  assert.deepEqual(clock.pending, [240_000]);
  await clock.advance(240_000);
  assert.deepEqual(clock.pending, [300_000]); // capped
  fail = false;
  await clock.advance(300_000);
  assert.equal(p.failureCount, 0);
  assert.deepEqual(clock.pending, [60_000]);
});

test("pauses while unfocused and refreshes when focus returns", async () => {
  const clock = new FakeClock();
  let runs = 0;
  const p = new Poller({ intervalMs: 1000, clock, run: async () => void runs++ });
  p.start();
  await flush();
  p.setFocused(false);
  assert.deepEqual(clock.pending, []);
  await clock.advance(10_000);
  assert.equal(runs, 1);
  p.setFocused(true);
  await flush();
  assert.equal(runs, 2);
  assert.deepEqual(clock.pending, [1000]);
});

test("start twice does not double-poll", async () => {
  const clock = new FakeClock();
  let runs = 0;
  const p = new Poller({ intervalMs: 1000, clock, run: async () => void runs++ });
  p.start();
  p.start();
  await flush();
  assert.equal(runs, 1);
  assert.equal(clock.pending.length, 1);
});
