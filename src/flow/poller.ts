// Polling scheduler: paused while the window is unfocused, exponential backoff on errors. The clock is injected.
export interface Clock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface PollerOptions {
  intervalMs: number;
  maxBackoffMs?: number;
  clock: Clock;
  run(): Promise<void>;
}

export class Poller {
  private handle: unknown;
  private running = false;
  private focused = true;
  private failures = 0;
  private busy = false;

  constructor(private opts: PollerOptions) {}

  /** The delay before the next tick: the interval, doubled per consecutive failure up to the cap. */
  get delay(): number {
    const cap = this.opts.maxBackoffMs ?? 600_000;
    return Math.min(this.opts.intervalMs * 2 ** this.failures, Math.max(cap, this.opts.intervalMs));
  }

  get failureCount(): number {
    return this.failures;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    this.clear();
  }

  setInterval(ms: number): void {
    this.opts = { ...this.opts, intervalMs: ms };
    if (this.running && this.focused && !this.busy) this.schedule();
  }

  setFocused(focused: boolean): void {
    if (focused === this.focused) return;
    this.focused = focused;
    if (!this.running) return;
    if (!focused) this.clear();
    else if (!this.busy) void this.tick(); // refresh straight away when the window comes back
  }

  private clear(): void {
    if (this.handle !== undefined) this.opts.clock.clearTimeout(this.handle);
    this.handle = undefined;
  }

  private schedule(): void {
    this.clear();
    if (!this.running || !this.focused) return;
    this.handle = this.opts.clock.setTimeout(() => void this.tick(), this.delay);
  }

  private async tick(): Promise<void> {
    this.clear();
    if (!this.running || !this.focused || this.busy) return;
    this.busy = true;
    try {
      await this.opts.run();
      this.failures = 0;
    } catch {
      this.failures = Math.min(this.failures + 1, 10);
    } finally {
      this.busy = false;
    }
    this.schedule();
  }
}
