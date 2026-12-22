// "Try as theme" and "Reset theme": writes a generated theme into the user settings and takes it out again.
// Pure logic, no VS Code imports; ui/themeTry.ts gives it the real settings and storage.
//
// The rules that keep the person's settings safe:
// - The backup holds only their own values. It is saved before anything is written.
// - Restoring compares each value with what we wrote. A value that differs was changed by them, and stays.

import { BASE_THEME, GeneratedTheme, Mode, RULE_PREFIX, generateTheme } from "./themeGen";

export const THEME_SETTINGS = [
  "workbench.colorCustomizations",
  "editor.tokenColorCustomizations",
  "editor.semanticTokenColorCustomizations",
  "window.autoDetectColorScheme",
  "workbench.colorTheme"
];

// Setting name to user value. A setting that is not in the object is not set.
export type Values = Record<string, unknown>;

export interface Backup {
  previous: Values;
  // What we may have written: one entry, or more while a write is unfinished.
  applied: Values[];
}

export interface TrialStore {
  read(key: string): unknown;
  write(key: string, value: unknown): PromiseLike<void>;
  getBackup(): Backup | undefined;
  setBackup(backup: Backup | undefined): PromiseLike<void>;
}

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain => typeof v === "object" && v !== null && !Array.isArray(v);
const isOurRule = (r: unknown): boolean => isPlain(r) && String(r.name).startsWith(RULE_PREFIX);

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isPlain(a) || !isPlain(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
}

// The person's own value of a setting, given its current value, what we wrote and what was there before.
export function restoreValue(current: unknown, ours: unknown[], previous: unknown): unknown {
  if (same(current, previous) || ours.some((o) => same(current, o))) return previous;
  if (Array.isArray(current)) {
    const kept = current.filter((r) => !isOurRule(r));
    if (same(kept, previous) || (kept.length === 0 && previous === undefined)) return previous;
    return kept;
  }
  if (!isPlain(current)) return current;
  const before = isPlain(previous) ? previous : {};
  const written = ours.map((o) => (isPlain(o) ? o : {}));
  const out: Plain = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(current)])) {
    const value = restoreValue(
      current[key],
      written.map((o) => o[key]),
      before[key]
    );
    if (value !== undefined) out[key] = value;
  }
  return Object.keys(out).length === 0 && previous === undefined ? undefined : out;
}

function restoreAll(current: Values, applied: Values[], previous: Values): Values {
  const out: Values = {};
  for (const key of THEME_SETTINGS) {
    // A whole setting that is gone was cleared by hand, often to get rid of the theme: put the old one back.
    const value =
      current[key] === undefined
        ? previous[key]
        : restoreValue(
            current[key],
            applied.map((a) => a[key]),
            previous[key]
          );
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// The settings with the theme laid over the person's own.
export function composeValues(user: Values, theme: GeneratedTheme): Values {
  const object = (key: string): Plain => (isPlain(user[key]) ? (user[key] as Plain) : {});
  const tokens = object("editor.tokenColorCustomizations");
  const rules = Array.isArray(tokens.textMateRules) ? tokens.textMateRules : [];
  const out: Values = {
    ...user,
    // Their own theme-scoped blocks ("[Name]") are other keys, so they are kept as they are.
    "workbench.colorCustomizations": { ...object("workbench.colorCustomizations"), ...theme.colors },
    "editor.tokenColorCustomizations": { ...tokens, textMateRules: [...rules, ...theme.rules] },
    // Semantic colours come from the base theme and would override ours.
    "editor.semanticTokenColorCustomizations": {
      ...object("editor.semanticTokenColorCustomizations"),
      enabled: false
    },
    // The built-in theme of the same kind, so that whatever we do not set still fits dark or light.
    "workbench.colorTheme": BASE_THEME[theme.mode]
  };
  // With this on, VS Code ignores workbench.colorTheme.
  if (user["window.autoDetectColorScheme"] === true) out["window.autoDetectColorScheme"] = false;
  return out;
}

// A theme left in the settings with no backup, for example after the extension data was cleared. Our rules
// name the colour they came from, so exactly what we wrote can be told apart and taken out.
function withoutLeftovers(current: Values): Values | undefined {
  const tokens = current["editor.tokenColorCustomizations"];
  const rules = isPlain(tokens) && Array.isArray(tokens.textMateRules) ? tokens.textMateRules : [];
  const found = new RegExp("^" + RULE_PREFIX + "(#[0-9a-f]{6}) (dark|light):").exec(
    String((rules.find(isOurRule) as Plain | undefined)?.name)
  );
  if (!found) return undefined;
  const written = composeValues({}, generateTheme(found[1], found[2] as Mode));
  const out: Values = { ...current };
  for (const key of ["workbench.colorCustomizations", "editor.tokenColorCustomizations"]) {
    out[key] = restoreValue(current[key], [written[key]], undefined);
  }
  const semantic = "editor.semanticTokenColorCustomizations";
  out[semantic] = restoreValue(current[semantic], [written[semantic]], undefined);
  return out;
}

export class ThemeTrial {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly store: TrialStore) {}

  // One change at a time: a second click must not read half-written settings.
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private read(): Values {
    const out: Values = {};
    for (const key of THEME_SETTINGS) {
      const value = this.store.read(key);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }

  private async write(values: Values): Promise<void> {
    for (const key of THEME_SETTINGS) {
      if (!same(this.store.read(key), values[key])) await this.store.write(key, values[key]);
    }
  }

  // The person's own settings, without any theme of ours.
  private own(backup: Backup | undefined): Values {
    const current = this.read();
    if (backup) return restoreAll(current, backup.applied, backup.previous);
    return withoutLeftovers(current) ?? current;
  }

  apply(theme: GeneratedTheme): Promise<void> {
    return this.run(async () => {
      const backup = this.store.getBackup();
      const previous = this.own(backup);
      const next = composeValues(previous, theme);
      await this.store.setBackup({ previous, applied: [...(backup?.applied ?? []), next] });
      try {
        await this.write(next);
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        const undone = await this.restore().then(
          () => true,
          () => false
        );
        throw new Error(
          `Could not apply the theme: ${why} ` +
            (undone ? "Your settings were put back." : "Fix that, then press Reset theme to put your settings back.")
        );
      }
      await this.store.setBackup({ previous, applied: [next] });
    });
  }

  private async restore(): Promise<boolean> {
    const backup = this.store.getBackup();
    if (!backup && !withoutLeftovers(this.read())) return false;
    await this.write(this.own(backup));
    // Only now: if a write failed, the backup is still there for another go.
    await this.store.setBackup(undefined);
    return true;
  }

  // False when there was nothing to reset.
  reset(): Promise<boolean> {
    return this.run(() => this.restore());
  }
}
