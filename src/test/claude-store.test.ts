import { test } from "node:test";
import * as assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as store from "../claude/store";

function temp() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "devtool-claude-")));
  const workspace = path.join(root, "project");
  const home = path.join(root, "home");
  fs.mkdirSync(workspace);
  fs.mkdirSync(home);
  return { root, workspace, f: store.claudeFolders(home, {}, workspace) };
}

const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
// Windows needs no special rights for a junction.
const link = (target: string, at: string) => fs.symlinkSync(target, at, "junction");
const byName = (f: store.Folders, name: string) => store.scanItems(f).find((i) => i.name === name)!;

test("the user folder follows CLAUDE_CONFIG_DIR", () => {
  const home = path.resolve("h");
  assert.equal(store.claudeFolders(home, {}).userDir, path.join(home, ".claude"));
  assert.equal(store.claudeFolders(home, {}).userConfig, path.join(home, ".claude.json"));
  const custom = store.claudeFolders(home, { CLAUDE_CONFIG_DIR: path.resolve("c") });
  assert.equal(custom.userDir, path.resolve("c"));
  assert.equal(custom.userConfig, path.join(path.resolve("c"), ".claude.json"));
});

test("new items land where Claude Code reads them and are valid", () => {
  const { f, workspace } = temp();
  const description = 'Use when: a "release" is due';
  assert.equal(
    store.createItem(f, "project", "skills", "ship-it", description),
    path.join(workspace, ".claude", "skills", "ship-it", "SKILL.md")
  );
  assert.equal(
    store.createItem(f, "user", "agents", "reviewer", description),
    path.join(f.userDir, "agents", "reviewer.md")
  );
  assert.equal(
    store.createItem(f, "project", "commands", "deploy", description),
    path.join(workspace, ".claude", "commands", "deploy.md")
  );
  const items = store.scanItems(f);
  assert.deepEqual(
    items.map((i) => [i.scope, i.kind, i.name, i.error]),
    [
      ["project", "skills", "ship-it", undefined],
      ["project", "commands", "deploy", undefined],
      ["user", "agents", "reviewer", undefined]
    ]
  );
  assert.equal(items[0].description, description);
  assert.throws(() => store.createItem(f, "project", "skills", "ship-it", "d"), /already exists/);
});

test("names that are not plain are refused", () => {
  const { f, root } = temp();
  for (const name of ["..", "../x", "a/b", "a\\b", "A", "a b", ".x", "x.", "", "-a", "con", "synced", "a".repeat(65)]) {
    assert.throws(() => store.createItem(f, "project", "agents", name, "d"), Error, name);
  }
  assert.throws(() => store.createItem(f, "project", "../.." as store.Kind, "a", "d"), /Unknown kind/);
  assert.throws(() => store.createItem(f, "project", "agents", "a", "  "), /description/);
  assert.equal(fs.existsSync(path.join(root, "x.md")), false);
});

test("disable moves out of reach and enable brings it back unchanged", () => {
  const { f } = temp();
  store.createItem(f, "project", "skills", "s", "d");
  const base = store.scopeDir(f, "project")!;
  put(path.join(base, "skills", "s", "extra", "notes.txt"), "keep me");
  put(path.join(base, "agents", "team", "a.md"), "---\nname: a\ndescription: d\n---\n");
  const before = fs.readFileSync(path.join(base, "skills", "s", "SKILL.md"), "utf8");

  store.setEnabled(f, byName(f, "s"), false);
  store.setEnabled(f, byName(f, "a"), false);
  assert.equal(fs.existsSync(path.join(base, "skills", "s")), false);
  assert.ok(fs.existsSync(path.join(base, "disabled", "agents", "team", "a.md")));
  assert.equal(byName(f, "s").enabled, false);
  assert.throws(() => store.createItem(f, "project", "skills", "s", "d"), /already exists/);

  store.setEnabled(f, byName(f, "s"), true);
  store.setEnabled(f, byName(f, "a"), true);
  assert.equal(fs.readFileSync(path.join(base, "skills", "s", "SKILL.md"), "utf8"), before);
  assert.equal(fs.readFileSync(path.join(base, "skills", "s", "extra", "notes.txt"), "utf8"), "keep me");
  assert.equal(byName(f, "a").rel, "team/a");
});

test("enable does not overwrite a file of the same name", () => {
  const { f } = temp();
  const base = store.scopeDir(f, "project")!;
  put(path.join(base, "commands", "c.md"), "new");
  put(path.join(base, "disabled", "commands", "c.md"), "old");
  const off = store.scanItems(f).find((i) => !i.enabled)!;
  assert.throws(() => store.setEnabled(f, off, true), /already exists/);
  assert.equal(fs.readFileSync(off.file, "utf8"), "old");
});

test("invalid files are listed with the reason and left unchanged, also on save", () => {
  const { f } = temp();
  const base = store.scopeDir(f, "project")!;
  const bad = "---\ndescription: no name\n---\n";
  put(path.join(base, "agents", "bad.md"), bad);
  fs.mkdirSync(path.join(base, "skills", "empty"), { recursive: true });
  const items = store.scanItems(f);
  assert.match(items.find((i) => i.rel === "bad")!.error!, /name/);
  assert.match(items.find((i) => i.rel === "empty")!.error!, /SKILL\.md/);

  const it = items.find((i) => i.rel === "bad")!;
  const version = store.versionOf(store.readItem(f, it));
  assert.throws(() => store.saveItem(f, it, "---\nname: x\n", version), /Not saved/);
  assert.equal(fs.readFileSync(it.file, "utf8"), bad);
  const good = "---\nname: bad\ndescription: d\n---\n";
  assert.throws(() => store.saveItem(f, it, good, "stale"), /changed/);
  store.saveItem(f, it, good, version);
  assert.equal(fs.readFileSync(it.file, "utf8"), good);
});

test("links that lead out of .claude are not read, moved, saved or deleted", () => {
  const { f, root } = temp();
  const outside = path.join(root, "outside");
  put(path.join(outside, "SKILL.md"), "---\ndescription: private-text\n---\n");
  const base = store.scopeDir(f, "project")!;
  fs.mkdirSync(path.join(base, "skills"), { recursive: true });
  link(outside, path.join(base, "skills", "away"));
  const it = byName(f, "away");
  assert.match(it.error!, /outside/);
  assert.equal(it.description, "");
  assert.throws(() => store.readItem(f, it), /outside/);
  assert.throws(() => store.saveItem(f, it, "x", "v"), /Refused/);
  assert.throws(() => store.setEnabled(f, it, false), /Refused/);
  assert.throws(() => store.deletePath(f, it), /Refused/);

  // A kind folder that is itself a link out cannot be written into.
  link(outside, path.join(base, "agents"));
  assert.throws(() => store.createItem(f, "project", "agents", "a", "d"), /Refused/);
  assert.equal(fs.existsSync(path.join(outside, "a.md")), false);
});

test("a project .claude that leads out of the project is ignored", () => {
  const { f, root, workspace } = temp();
  put(path.join(root, "elsewhere", "commands", "c.md"), "x");
  link(path.join(root, "elsewhere"), path.join(workspace, ".claude"));
  assert.equal(store.scopeDir(f, "project"), undefined);
  assert.deepEqual(store.scanItems(f), []);
  assert.throws(() => store.createItem(f, "project", "skills", "a", "d"), /no .claude folder/);
});

test("settings are summarised, masked, validated and only edited in the page without secrets", () => {
  const { f, workspace } = temp();
  const file = store.createSettings(f, "project:settings.json");
  assert.equal(file, path.join(workspace, ".claude", "settings.json"));
  const get = (id: string) => store.scanSettings(f).find((s) => s.id === id)!;
  assert.equal(get("project:settings.json").editable, true);
  assert.equal(get("project:settings.local.json").exists, false);

  const text = store.readSettings(f, "project:settings.json");
  const version = store.versionOf(text);
  assert.throws(() => store.saveSettings(f, "project:settings.json", "{,}", version), /Not saved/);
  assert.throws(() => store.saveSettings(f, "project:settings.json", '{"env":{"A":1}}', version), /Not saved/);
  assert.equal(fs.readFileSync(file, "utf8"), text);
  store.saveSettings(f, "project:settings.json", '{"env":{"A":"hunter2"}}', version);
  assert.equal(get("project:settings.json").editable, false);
  assert.doesNotMatch(JSON.stringify(get("project:settings.json").sections), /hunter2/);
  assert.throws(() => store.readSettings(f, "project:settings.json"), /secret/);

  put(path.join(workspace, ".claude", "settings.local.json"), '{"token": "hunter2",}');
  const broken = get("project:settings.local.json");
  assert.match(broken.error!, /not valid JSON/);
  assert.doesNotMatch(JSON.stringify(broken), /hunter2/);
  assert.throws(() => store.readSettings(f, "project:nothing"), /cannot be changed/);
});

test("only MCP servers are taken from .claude.json, and it cannot be changed", () => {
  const { f, workspace } = temp();
  put(
    f.userConfig,
    JSON.stringify({
      oauthAccount: { emailAddress: "private-account" },
      mcpServers: { mine: { command: "npx", env: { K: "hunter2" } } },
      projects: {
        [workspace.replace(/\\/g, "/")]: { mcpServers: { here: { type: "http", url: "https://example.com" } } },
        "/other": { mcpServers: { not: { command: "private-other" } } }
      }
    })
  );
  const config = store.scanSettings(f).find((s) => s.id === "user:.claude.json")!;
  const shown = JSON.stringify(config.sections);
  assert.match(shown, /mine \(stdio\) npx/);
  assert.match(shown, /here \(http\)/);
  assert.doesNotMatch(shown, /private|hunter2/);
  assert.equal(config.readOnly, true);
  assert.equal(config.editable, false);
  for (const change of [store.readSettings, store.createSettings, store.deleteSettingsPath]) {
    assert.throws(() => change(f, "user:.claude.json"), /cannot be changed/);
  }
});

test('"/" names come from enabled commands and skills that can be typed, and hold no file content', () => {
  const { workspace, f } = temp();
  const dir = path.join(workspace, ".claude");
  put(path.join(dir, "commands", "front", "part.md"), "SECRET body\n");
  put(path.join(dir, "skills", "folder", "SKILL.md"), "---\nname: named\ndescription: SECRET\n---\n");
  put(path.join(dir, "skills", "hidden", "SKILL.md"), "---\nuser-invocable: false\n---\n");
  put(path.join(dir, "disabled", "commands", "off.md"), "x\n");
  put(path.join(f.userDir, "commands", "mine.md"), "x\n");
  assert.deepEqual(store.slashNames(f), [
    { name: "named", kind: "skill", scope: "project" },
    { name: "front:part", kind: "command", scope: "project" },
    { name: "mine", kind: "command", scope: "user" }
  ]);
});
