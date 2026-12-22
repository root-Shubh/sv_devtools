import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as vm from "node:vm";
import { generateTheme, GeneratedTheme, Mode, MIN_CONTRAST, RULE_PREFIX } from "../lab/themeGen";
import { Backup, ThemeTrial, TrialStore, Values } from "../lab/themeTrial";
import { contrastRatio, parseColor, Rgb } from "../lab/color";
import { pickerClientSource } from "../lab/pickerClient";

const rgb = (hex: string): Rgb => (parseColor(hex) as { color: Rgb }).color;
const ratio = (a: string, b: string): number => contrastRatio(rgb(a), rgb(b));

// Near black, near white, greys, the corners of the RGB cube, and a spread of everything between.
function manyColours(): string[] {
  const out = ["#000000", "#010101", "#020000", "#ffffff", "#fefefe", "#fffffe", "#808080", "#777777"];
  const steps = [0, 51, 102, 153, 204, 255];
  const hex = (n: number): string => n.toString(16).padStart(2, "0");
  for (const r of steps) for (const g of steps) for (const b of steps) out.push("#" + hex(r) + hex(g) + hex(b));
  for (let i = 0; i < 256; i += 15) out.push("#" + hex(i).repeat(3));
  return out;
}

const codeBackgrounds = [
  "editor.background",
  "editor.lineHighlightBackground",
  "editor.selectionBackground",
  "editor.inactiveSelectionBackground",
  "editor.selectionHighlightBackground",
  "editor.wordHighlightBackground",
  "editor.findMatchBackground",
  "editorWidget.background"
];

function failures(theme: GeneratedTheme): string[] {
  const out: string[] = [];
  const check = (what: string, fg: string, bg: string): void => {
    const r = ratio(fg, bg);
    if (!(r >= MIN_CONTRAST)) out.push(`${theme.base} ${theme.mode} ${what} ${r.toFixed(2)}`);
  };
  for (const [fg, bg] of theme.pairs) check(`${fg} on ${bg}`, theme.colors[fg], theme.colors[bg]);
  for (const rule of theme.rules) {
    for (const bg of codeBackgrounds) check(`${rule.name} on ${bg}`, rule.settings.foreground, theme.colors[bg]);
  }
  return out;
}

test("text and syntax colours reach 4.5:1 for any base colour, dark and light", () => {
  const bad: string[] = [];
  for (const colour of manyColours()) {
    for (const mode of ["dark", "light"] as Mode[]) bad.push(...failures(generateTheme(colour, mode)));
  }
  assert.deepEqual(bad.slice(0, 10), []);
});

test("every text colour of the theme is one that was checked", () => {
  const theme = generateTheme("#1f6feb", "dark");
  const checked = new Set(theme.pairs.map(([fg]) => fg));
  const marks = /progress\.foreground$/;
  for (const key of Object.keys(theme.colors)) {
    if (/foreground\d?$/i.test(key) && !marks.test(key)) assert.ok(checked.has(key), key);
  }
  for (const key of Object.keys(theme.colors)) assert.match(theme.colors[key], /^#[0-9a-f]{6}$/, key);
});

test("a dark theme is dark, a light one is light, and syntax uses more than one hue", () => {
  const dark = generateTheme("#1f6feb", "dark");
  const light = generateTheme("#1f6feb", "light");
  assert.ok(ratio(dark.colors["editor.background"], "#000000") < 2);
  assert.ok(ratio(light.colors["editor.background"], "#ffffff") < 1.2);
  assert.ok(new Set(dark.rules.map((r) => r.settings.foreground)).size > 8);
  assert.throws(() => generateTheme("not a colour", "dark"), /Not a colour/);
});

// ---- Trying and resetting ----

const own = (): Values => ({
  "workbench.colorTheme": "Monokai",
  "workbench.colorCustomizations": {
    "editor.background": "#112233",
    "minimap.background": "#000000",
    "[Monokai]": { "editor.foreground": "#eeeeee" }
  },
  "editor.tokenColorCustomizations": {
    comments: "#ff0000",
    textMateRules: [{ scope: "string", settings: { foreground: "#00ff00" } }],
    "[Monokai]": { strings: "#123456" }
  }
});

class Fake implements TrialStore {
  settings: Values;
  backup: Backup | undefined;
  failOn = new Set<number>();
  writes = 0;
  constructor(settings: Values = own()) {
    this.settings = structuredClone(settings);
  }
  read(key: string): unknown {
    return structuredClone(this.settings[key]);
  }
  async write(key: string, value: unknown): Promise<void> {
    this.writes++;
    if (this.failOn.has(this.writes)) throw new Error("settings.json is read only.");
    if (value === undefined) delete this.settings[key];
    else this.settings[key] = JSON.parse(JSON.stringify(value));
  }
  getBackup(): Backup | undefined {
    return structuredClone(this.backup);
  }
  async setBackup(backup: Backup | undefined): Promise<void> {
    // globalState keeps JSON.
    this.backup = backup && JSON.parse(JSON.stringify(backup));
  }
}

const blue = generateTheme("#1f6feb", "dark");
const red = generateTheme("#cc3333", "light");
const colorsOf = (f: Fake) => f.settings["workbench.colorCustomizations"] as Record<string, unknown>;
const tokensOf = (f: Fake) => f.settings["editor.tokenColorCustomizations"] as Record<string, unknown>;

test("trying merges over the person's own settings and keeps theme blocks", async () => {
  const f = new Fake();
  await new ThemeTrial(f).apply(blue);
  assert.equal(colorsOf(f)["editor.background"], blue.colors["editor.background"]);
  assert.equal(colorsOf(f)["minimap.background"], "#000000");
  assert.deepEqual(colorsOf(f)["[Monokai]"], { "editor.foreground": "#eeeeee" });
  assert.deepEqual(tokensOf(f)["[Monokai]"], { strings: "#123456" });
  assert.equal(tokensOf(f).comments, "#ff0000");
  assert.equal((tokensOf(f).textMateRules as unknown[]).length, 1 + blue.rules.length);
  assert.equal(f.settings["workbench.colorTheme"], "Default Dark Modern");
  assert.deepEqual(f.settings["editor.semanticTokenColorCustomizations"], { enabled: false });
});

test("several tries then reset return the original, also after a restart", async () => {
  for (const start of [own(), {}, { "window.autoDetectColorScheme": true }]) {
    const f = new Fake(start);
    const first = new ThemeTrial(f);
    await first.apply(blue);
    await first.apply(red);
    await first.apply(blue);
    assert.equal(await new ThemeTrial(f).reset(), true); // a new object, as after a restart
    assert.deepEqual(f.settings, start);
    assert.equal(f.backup, undefined);
  }
});

test("a restart followed by another try does not back up themed values", async () => {
  const f = new Fake();
  await new ThemeTrial(f).apply(blue);
  await new ThemeTrial(f).apply(red);
  assert.deepEqual(f.getBackup()?.previous, own());
});

test("automatic light and dark switching is turned off while trying", async () => {
  const f = new Fake({ "window.autoDetectColorScheme": true });
  await new ThemeTrial(f).apply(blue);
  assert.equal(f.settings["window.autoDetectColorScheme"], false);
});

test("reset with no backup changes nothing", async () => {
  const f = new Fake();
  assert.equal(await new ThemeTrial(f).reset(), false);
  assert.equal(f.writes, 0);
});

test("edits by hand during a try survive the next try and the reset", async () => {
  const f = new Fake();
  const trial = new ThemeTrial(f);
  await trial.apply(blue);
  colorsOf(f)["minimap.background"] = "#999999"; // changed their own
  colorsOf(f)["statusBar.background"] = "#abcdef"; // changed one of ours
  colorsOf(f)["sash.hoverBorder"] = "#fedcba"; // added
  (tokensOf(f).textMateRules as unknown[]).push({ scope: "comment", settings: { foreground: "#010203" } });
  await trial.apply(red);
  await trial.reset();
  const expected = own();
  Object.assign(expected["workbench.colorCustomizations"] as object, {
    "minimap.background": "#999999",
    "statusBar.background": "#abcdef",
    "sash.hoverBorder": "#fedcba"
  });
  (expected["editor.tokenColorCustomizations"] as { textMateRules: unknown[] }).textMateRules.push({
    scope: "comment",
    settings: { foreground: "#010203" }
  });
  assert.deepEqual(f.settings, expected);
});

test("a theme picked by hand during a try is kept; cleared customisations come back", async () => {
  const f = new Fake();
  const trial = new ThemeTrial(f);
  await trial.apply(blue);
  f.settings["workbench.colorTheme"] = "Abyss";
  delete f.settings["workbench.colorCustomizations"];
  await trial.reset();
  assert.deepEqual(f.settings, { ...own(), "workbench.colorTheme": "Abyss" });
});

test("a write that fails halfway is rolled back, on the first try and on a later one", async () => {
  for (const failAt of [1, 2, 3, 4]) {
    const f = new Fake();
    f.failOn.add(failAt);
    await assert.rejects(new ThemeTrial(f).apply(blue), /read only\. Your settings were put back/);
    assert.deepEqual(f.settings, own(), `failed write ${failAt}`);
    assert.equal(f.backup, undefined);
  }
  const f = new Fake();
  const trial = new ThemeTrial(f);
  await trial.apply(blue);
  f.failOn.add(f.writes + 2);
  await assert.rejects(trial.apply(red), /put back/);
  assert.deepEqual(f.settings, own());
});

test("when putting back fails too, or the window closes mid-write, reset still restores", async () => {
  const f = new Fake();
  const trial = new ThemeTrial(f);
  await trial.apply(blue);
  const failing = f.writes;
  for (let i = 2; i < 40; i++) f.failOn.add(failing + i);
  await assert.rejects(trial.apply(red), /press Reset theme/);
  await assert.rejects(trial.reset());
  assert.ok(f.backup, "the backup is kept");
  f.failOn.clear();
  await new ThemeTrial(f).reset();
  assert.deepEqual(f.settings, own());
});

test("a theme left without its backup is recognised and removed, never backed up", async () => {
  const start = own();
  delete (start["workbench.colorCustomizations"] as Record<string, unknown>)["editor.background"];
  const f = new Fake(start);
  await new ThemeTrial(f).apply(blue);
  f.backup = undefined;
  await new ThemeTrial(f).apply(red);
  assert.ok(!JSON.stringify(f.getBackup()?.previous).includes(RULE_PREFIX));
  f.backup = undefined;
  assert.equal(await new ThemeTrial(f).reset(), true);
  assert.deepEqual(f.settings, { ...start, "workbench.colorTheme": "Default Light Modern" });
});

test("two clicks in a row are applied one after the other", async () => {
  const f = new Fake();
  const trial = new ThemeTrial(f);
  await Promise.all([trial.apply(blue), trial.apply(red)]);
  assert.deepEqual(f.getBackup()?.previous, own());
  await trial.reset();
  assert.deepEqual(f.settings, own());
});

test("the buttons send the picked colour and the dark or light choice", () => {
  const nodes = new Map<string, { click?: () => void; setAttribute: () => void }>();
  const node = (id: string) => {
    if (!nodes.has(id)) {
      const n = {
        setAttribute: () => undefined,
        addEventListener: (_: string, run: () => void) => Object.assign(n, { click: run })
      };
      nodes.set(id, n);
    }
    return nodes.get(id)!;
  };
  const sent: unknown[] = [];
  const context = vm.createContext({
    $: node,
    input: { value: "#ff8800" },
    vscode: { postMessage: (m: unknown) => sent.push(JSON.parse(JSON.stringify(m))) },
    document: { body: { classList: { contains: () => true } } }
  });
  vm.runInContext(pickerClientSource(), context);
  vm.runInContext("initTheme()", context);
  node("pk-theme-try").click!();
  node("pk-theme-dark").click!();
  node("pk-theme-try").click!();
  node("pk-theme-reset").click!();
  assert.deepEqual(sent, [
    { type: "themeTry", input: "#ff8800", mode: "light" },
    { type: "themeTry", input: "#ff8800", mode: "dark" },
    { type: "themeReset" }
  ]);
});
