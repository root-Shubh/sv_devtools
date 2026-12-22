// Builds a whole VS Code theme from one colour. Pure functions, no VS Code imports.
//
// Surfaces take the hue of the base colour. Text and syntax take the base, its complement and neighbouring
// hues, and every text colour is then moved towards white (dark) or black (light) until it reaches 4.5:1
// on each background it can appear on. That works for any base, because the surfaces stay near the ends
// of the lightness scale.

import { Rgb, contrastRatio, oklchToRgbFit, parseColor, rgbToOklch, toHex } from "./color";
import type { Mode } from "./palette";

export type { Mode };

export const MIN_CONTRAST = 4.5;
export const BASE_THEME: Record<Mode, string> = { dark: "Default Dark Modern", light: "Default Light Modern" };

// Marks our token rules, so that they can be found again and told apart from the person's own.
export const RULE_PREFIX = "Dev Tool try ";

export interface TokenRule {
  name: string;
  scope: string[];
  settings: { foreground: string };
}

export interface GeneratedTheme {
  base: string;
  mode: Mode;
  colors: Record<string, string>;
  rules: TokenRule[];
  // Every [text colour, background] that was checked, by colour key.
  pairs: [string, string][];
}

// TextMate scopes by role. They are the scopes that the built-in Modern themes colour, written the same
// way, so that no colour of the base theme (made for another background) is left over.
const SCOPES: Record<string, string> = {
  plain:
    "meta.embedded|source.groovy.embedded|string meta.image.inline.markdown|variable.legacy.builtin.python|meta.template.expression|storage.modifier.import.java|variable.language.wildcard.java|storage.modifier.package.java|entity.name.label",
  operator: "keyword.operator|keyword.operator.quantifier.regexp|punctuation.definition.tag",
  comment: "comment|punctuation.definition.quote.begin.markdown",
  keyword:
    "keyword|storage|storage.type|storage.modifier|constant.language|variable.language|meta.preprocessor|entity.name.function.preprocessor|keyword.operator.noexcept|keyword.operator.new|keyword.operator.expression|keyword.operator.cast|keyword.operator.sizeof|keyword.operator.alignof|keyword.operator.typeid|keyword.operator.alignas|keyword.operator.instanceof|keyword.operator.logical.python|keyword.operator.wordlike|constant.character|constant.other.option|punctuation.definition.template-expression.begin|punctuation.definition.template-expression.end|punctuation.section.embedded|punctuation.section.embedded.begin.php|punctuation.section.embedded.end.php",
  control:
    "keyword.control|source.cpp keyword.operator.new|source.cpp keyword.operator.delete|keyword.operator.delete|keyword.other.using|keyword.other.directive.using|keyword.other.operator|entity.name.operator|punctuation.definition.list.begin.markdown",
  function:
    "entity.name.function|support.function|support.constant.handlebars|source.powershell variable.other.member|entity.name.operator.custom-literal",
  type: "support.class|support.type|entity.name.type|entity.name.namespace|entity.other.attribute|entity.name.scope-resolution|entity.name.class|storage.type.numeric.go|storage.type.byte.go|storage.type.boolean.go|storage.type.string.go|storage.type.uintptr.go|storage.type.error.go|storage.type.rune.go|storage.type.cs|storage.type.generic.cs|storage.type.modifier.cs|storage.type.variable.cs|storage.type.annotation.java|storage.type.generic.java|storage.type.java|storage.type.object.array.java|storage.type.primitive.array.java|storage.type.primitive.java|storage.type.token.java|storage.type.groovy|storage.type.annotation.groovy|storage.type.parameters.groovy|storage.type.generic.groovy|storage.type.object.array.groovy|storage.type.primitive.array.groovy|storage.type.primitive.groovy|meta.type.cast.expr|meta.type.new.expr|support.constant.math|support.constant.dom|support.constant.json|entity.other.inherited-class|punctuation.separator.namespace.ruby",
  string:
    "string|meta.embedded.assembly|string.tag|string.value|meta.preprocessor.string|markup.inline.raw|support.constant.property-value|support.constant.font-name|support.constant.media-type|support.constant.media|constant.other.color.rgb-value|constant.other.rgb-value|support.constant.color|string.comment.buffered.block.pug|string.quoted.pug|string.interpolated.pug|string.unquoted.plain.in.yaml|string.unquoted.plain.out.yaml|string.unquoted.block.yaml|string.quoted.single.yaml|string.quoted.double.xml|string.quoted.single.xml|string.unquoted.cdata.xml|string.quoted.double.html|string.quoted.single.html|string.unquoted.html|string.quoted.single.handlebars|string.quoted.double.handlebars",
  number:
    "constant.numeric|variable.other.enummember|keyword.operator.plus.exponent|keyword.operator.minus.exponent|keyword.other.unit|meta.preprocessor.numeric|constant.sha.git-rebase",
  variable:
    "variable|meta.definition.variable.name|support.variable|entity.name.variable|constant.other.placeholder|meta.object-literal.key|source.css variable|source.coffee.embedded",
  constant: "variable.other.constant|variable.other.enummember",
  property:
    "support.type.property-name|support.type.vendored.property-name|support.type.property-name.json|meta.structure.dictionary.key.python|entity.other.attribute-name|support.function.git-rebase",
  tag: "entity.name.tag|entity.name.selector|entity.name.tag.css|entity.name.tag.less|header",
  selector:
    "entity.other.attribute-name.class.css|source.css entity.other.attribute-name.class|entity.other.attribute-name.id.css|entity.other.attribute-name.parent-selector.css|entity.other.attribute-name.parent.less|source.css entity.other.attribute-name.pseudo-class|entity.other.attribute-name.pseudo-element.css|source.css.less entity.other.attribute-name.id|entity.other.attribute-name.scss",
  regexp:
    "constant.regexp|string.regexp|punctuation.definition.group.regexp|punctuation.definition.group.assertion.regexp|punctuation.definition.character-class.regexp|punctuation.character.set.begin.regexp|punctuation.character.set.end.regexp|keyword.operator.negation.regexp|support.other.parenthesis.regexp|constant.character.character-class.regexp|constant.other.character-class.set.regexp|constant.other.character-class.regexp|constant.character.set.regexp",
  escape: "constant.character.escape|keyword.operator.or.regexp|keyword.control.anchor.regexp",
  invalid: "invalid",
  heading: "markup.heading|markup.bold|meta.diff.header",
  italic: "markup.italic",
  inserted: "markup.inserted",
  deleted: "markup.deleted",
  changed: "markup.changed"
};

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const rgb = (hex: string): Rgb => (parseColor(hex) as { color: Rgb }).color;
const ratio = (a: string, b: string): number => contrastRatio(rgb(a), rgb(b));
const lch = (L: number, C: number, h: number): string => toHex(oklchToRgbFit({ L, C, h: (h + 360) % 360 }));

// Black or white, whichever reads better. The better one is at least 4.58:1 on any colour.
const onColor = (bg: string): string => (ratio("#ffffff", bg) >= ratio("#000000", bg) ? "#ffffff" : "#000000");

export function generateTheme(hex: string, mode: Mode): GeneratedTheme {
  const parsed = parseColor(hex);
  if (!parsed.ok) throw new Error(parsed.message);
  const base = toHex(parsed.color);
  const seed = rgbToOklch(parsed.color);
  const dark = mode === "dark";
  // A grey has no hue: the surfaces stay grey, and syntax borrows a blue so that tokens can be told apart.
  const grey = seed.C < 0.02;
  const H = grey ? 250 : seed.h;
  const tint = grey ? 0 : seed.C;
  const chroma = grey ? 0.08 : clamp(seed.C, 0.08, 0.15);

  const surface = (darkL: number, lightL: number, extra = 1, h = H): string =>
    lch(dark ? darkL : lightL, Math.min(tint * (dark ? 0.25 : 0.12) * extra, (dark ? 0.04 : 0.02) * extra), h);

  const editor = surface(0.21, 0.985);
  const side = surface(0.19, 0.965);
  const chrome = surface(0.17, 0.945);
  const widget = surface(0.24, 0.975);
  const inputBg = surface(0.25, 0.995);
  const line = surface(0.24, 0.955);
  const hover = surface(0.28, 0.93, 1.5);
  const selection = surface(0.33, 0.89, 3);
  const inactive = surface(0.29, 0.92, 2);
  const word = surface(0.3, 0.915, 2, H + 30);
  const find = surface(0.34, 0.89, 3, H + 180);
  const border = surface(0.33, 0.87, 2);
  const status = surface(0.29, 0.9, 3);

  const colors: Record<string, string> = {};
  const pairs: [string, string][] = [];

  // A colour with the wanted hue that reads on all the backgrounds.
  const readable = (h: number, c: number, bgs: string[], darkL = 0.78, lightL = 0.5): string => {
    for (let L = dark ? darkL : lightL; L > 0 && L < 1; L += dark ? 0.01 : -0.01) {
      const out = lch(L, c, h);
      if (bgs.every((bg) => ratio(out, bg) >= MIN_CONTRAST)) return out;
    }
    return dark ? "#ffffff" : "#000000";
  };

  const fill = (keys: string, value: string): void => {
    for (const k of keys.split(" ")) colors[k] = value;
  };
  // Text colour keys, and the background keys each of them is drawn on.
  const text = (keys: string, on: string, h: number, c: number, darkL?: number, lightL?: number): void => {
    const bgKeys = on.split(" ");
    const value = readable(
      h,
      c,
      bgKeys.map((k) => colors[k]),
      darkL,
      lightL
    );
    for (const k of keys.split(" ")) {
      colors[k] = value;
      for (const b of bgKeys) pairs.push([k, b]);
    }
  };

  // ---- Backgrounds ----
  fill(
    "editor.background tab.activeBackground tab.selectedBackground peekViewEditor.background terminal.background breadcrumb.background editorGutter.background",
    editor
  );
  fill(
    "sideBar.background sideBarSectionHeader.background panel.background editorGroupHeader.tabsBackground tab.inactiveBackground peekViewResult.background editorGroupHeader.connectedTabsBackground notebook.selectedCellBackground",
    side
  );
  fill(
    "activityBar.background titleBar.activeBackground titleBar.inactiveBackground notificationCenterHeader.background peekViewTitle.background",
    chrome
  );
  fill(
    "editorWidget.background editorSuggestWidget.background editorHoverWidget.background quickInput.background menu.background notifications.background debugToolBar.background welcomePage.tileBackground textCodeBlock.background textBlockQuote.background diffEditor.unchangedRegionBackground",
    widget
  );
  fill(
    "input.background dropdown.background dropdown.listBackground checkbox.background settings.dropdownBackground settings.textInputBackground settings.numberInputBackground textPreformat.background editorInlayHint.background",
    inputBg
  );
  fill("editor.lineHighlightBackground", line);
  fill(
    "list.hoverBackground tab.hoverBackground tab.unfocusedHoverBackground toolbar.hoverBackground statusBarItem.hoverBackground statusBarItem.compactHoverBackground modernActivityBarItem.hoverBackground",
    hover
  );
  fill(
    "editor.selectionBackground list.activeSelectionBackground menu.selectionBackground quickInputList.focusBackground editorSuggestWidget.selectedBackground terminal.selectionBackground list.dropBackground",
    selection
  );
  fill(
    "editor.inactiveSelectionBackground list.inactiveSelectionBackground list.focusBackground terminal.inactiveSelectionBackground actionBar.toggledBackground inputOption.activeBackground modernActivityBarItem.activeBackground",
    inactive
  );
  fill("editor.selectionHighlightBackground editor.wordHighlightBackground editor.wordHighlightStrongBackground", word);
  fill(
    "editor.findMatchBackground editor.findMatchHighlightBackground peekViewEditor.matchHighlightBackground peekViewResult.matchHighlightBackground peekViewResult.selectionBackground",
    find
  );
  fill(
    "statusBar.background statusBar.noFolderBackground statusBar.inactiveBackground statusBar.debuggingBackground",
    status
  );
  fill("statusBarItem.prominentBackground", hover);
  fill("chat.slashCommandBackground", inactive);

  // ---- Solid accents: the chosen colour, kept away from the ends of the scale so it stays visible ----
  const accentL = clamp(seed.L, 0.45, 0.7);
  const accent = lch(accentL, seed.C, H);
  const accentText = onColor(accent);
  const accentHover = lch(accentL + (accentText === "#ffffff" ? -0.05 : 0.05), seed.C, H);
  const solid = (bgKeys: string, fgKeys: string, bg: string): void => {
    fill(bgKeys, bg);
    fill(fgKeys, onColor(bg));
    for (const f of fgKeys.split(" ")) for (const b of bgKeys.split(" ")) pairs.push([f, b]);
  };
  solid(
    "button.background activityBarBadge.background badge.background statusBarItem.remoteBackground",
    "button.foreground activityBarBadge.foreground badge.foreground statusBarItem.remoteForeground",
    accent
  );
  colors["button.hoverBackground"] = accentHover;
  pairs.push(["button.foreground", "button.hoverBackground"]);
  solid("button.secondaryBackground button.secondaryHoverBackground", "button.secondaryForeground", inactive);
  solid("statusBarItem.errorBackground", "statusBarItem.errorForeground", lch(0.5, 0.17, 27));
  solid("statusBarItem.warningBackground", "statusBarItem.warningForeground", lch(0.75, 0.14, 80));

  // ---- Lines and marks ----
  fill(
    "activityBar.border sideBar.border sideBarSectionHeader.border panel.border editorGroup.border titleBar.border statusBar.border tab.border editorGroupHeader.tabsBorder widget.border input.border dropdown.border checkbox.border menu.border menu.separatorBackground notifications.border pickerGroup.border settings.dropdownBorder settings.numberInputBorder settings.textInputBorder searchEditor.textInputBorder panelInput.border textBlockQuote.border notebook.cellBorderColor editorOverviewRuler.border editorIndentGuide.background1 surface.border modernActivityBar.border browser.border agentsChatInput.border agentsNewSessionButton.border agentsPanel.border button.border",
    border
  );
  fill(
    "focusBorder statusBar.focusBorder statusBarItem.focusBorder agentsChatInput.focusBorder activityBar.activeBorder tab.activeBorderTop tab.selectedBorderTop panelTitle.activeBorder progressBar.background inputOption.activeBorder list.focusAndSelectionOutline terminal.tab.activeBorder settings.modifiedItemIndicator welcomePage.progress.foreground tab.lastPinnedBorder",
    accent
  );
  fill("tab.activeBorder tab.unfocusedActiveBorder tab.unfocusedActiveBorderTop", editor);
  fill("editorIndentGuide.activeBackground1", lch(dark ? 0.5 : 0.7, Math.min(tint, 0.04), H));
  fill("editorGutter.addedBackground", lch(0.65, 0.13, 145));
  fill("editorGutter.modifiedBackground", accent);
  fill("editorGutter.deletedBackground", lch(0.6, 0.17, 27));

  // ---- Text ----
  const soft = Math.min(tint * 0.3, 0.03);
  const editorBgs =
    "editor.background editor.lineHighlightBackground editor.selectionBackground editor.inactiveSelectionBackground editor.selectionHighlightBackground editor.findMatchBackground";
  const surfaces =
    "editor.background sideBar.background activityBar.background editorWidget.background input.background list.hoverBackground list.activeSelectionBackground";
  text("editor.foreground", editorBgs + " editorWidget.background", H, soft, 0.88, 0.28);
  text("foreground icon.foreground", surfaces, H, soft, 0.86, 0.32);
  text("descriptionForeground disabledForeground", surfaces, H, soft, 0.72, 0.48);
  text(
    "sideBar.foreground sideBarTitle.foreground sideBarSectionHeader.foreground",
    "sideBar.background list.hoverBackground",
    H,
    soft,
    0.84,
    0.33
  );
  text("activityBar.foreground", "activityBar.background", H, soft, 0.92, 0.25);
  text("activityBar.inactiveForeground", "activityBar.background", H, soft, 0.68, 0.5);
  text(
    "modernActivityBarItem.activeForeground modernActivityBarItem.hoverForeground",
    "modernActivityBarItem.activeBackground modernActivityBarItem.hoverBackground",
    H,
    soft,
    0.92,
    0.25
  );
  text("titleBar.activeForeground", "titleBar.activeBackground", H, soft, 0.86, 0.32);
  text("titleBar.inactiveForeground", "titleBar.inactiveBackground", H, soft, 0.68, 0.5);
  text(
    "statusBar.foreground statusBar.debuggingForeground statusBarItem.hoverForeground",
    "statusBar.background statusBarItem.hoverBackground statusBarItem.prominentBackground",
    H,
    soft,
    0.9,
    0.28
  );
  text("tab.activeForeground tab.selectedForeground", "tab.activeBackground tab.hoverBackground", H, soft, 0.93, 0.22);
  text("tab.inactiveForeground", "tab.inactiveBackground tab.hoverBackground", H, soft, 0.7, 0.48);
  text(
    "breadcrumb.foreground panelTitle.inactiveForeground",
    "breadcrumb.background panel.background",
    H,
    soft,
    0.72,
    0.48
  );
  text("panelTitle.activeForeground terminal.foreground", "panel.background terminal.background", H, soft, 0.88, 0.28);
  text("terminalCursor.foreground editorCursor.foreground", "terminal.background editor.background", H, chroma);
  text(
    "list.activeSelectionForeground list.activeSelectionIconForeground",
    "list.activeSelectionBackground",
    H,
    soft,
    0.95,
    0.2
  );
  text("list.inactiveSelectionForeground", "list.inactiveSelectionBackground", H, soft, 0.9, 0.25);
  text("list.hoverForeground", "list.hoverBackground", H, soft, 0.9, 0.28);
  text("list.highlightForeground", "sideBar.background list.hoverBackground list.activeSelectionBackground", H, chroma);
  text("menu.foreground", "menu.background", H, soft, 0.86, 0.32);
  text("menu.selectionForeground", "menu.selectionBackground", H, soft, 0.95, 0.2);
  text("quickInput.foreground", "quickInput.background list.hoverBackground", H, soft, 0.86, 0.32);
  text(
    "quickInputList.focusForeground quickInputList.focusIconForeground",
    "quickInputList.focusBackground",
    H,
    soft,
    0.95,
    0.2
  );
  text("quickInputList.focusHighlightForeground", "quickInputList.focusBackground", H, chroma, 0.85, 0.4);
  text(
    "editorSuggestWidget.foreground editorHoverWidget.foreground editorWidget.foreground",
    "editorWidget.background",
    H,
    soft,
    0.86,
    0.32
  );
  text("editorSuggestWidget.selectedForeground", "editorSuggestWidget.selectedBackground", H, soft, 0.95, 0.2);
  text(
    "editorSuggestWidget.highlightForeground editorSuggestWidget.focusHighlightForeground",
    "editorWidget.background editorSuggestWidget.selectedBackground",
    H,
    chroma
  );
  text(
    "input.foreground dropdown.foreground settings.headerForeground keybindingLabel.foreground",
    "input.background editorWidget.background",
    H,
    soft,
    0.9,
    0.28
  );
  text("input.placeholderForeground", "input.background", H, soft, 0.68, 0.5);
  text("inputOption.activeForeground", "inputOption.activeBackground", H, soft, 0.95, 0.2);
  text(
    "notifications.foreground notificationCenterHeader.foreground",
    "notifications.background notificationCenterHeader.background",
    H,
    soft,
    0.88,
    0.3
  );
  const linkBgs = "editor.background sideBar.background editorWidget.background";
  text(
    "textLink.foreground textLink.activeForeground notificationLink.foreground editorLink.activeForeground pickerGroup.foreground",
    linkBgs,
    H,
    chroma
  );
  text("textPreformat.foreground", "textPreformat.background editor.background", H + 30, chroma);
  text("textSeparator.foreground", "editor.background", H, soft, 0.68, 0.5);
  text("chat.slashCommandForeground", "chat.slashCommandBackground", H, chroma, 0.85, 0.4);
  text("chat.editedFileForeground", linkBgs, 80, 0.11);
  text("editorLineNumber.foreground", "editor.background", H, soft, 0.64, 0.54);
  text("editorLineNumber.activeForeground", "editor.background editor.lineHighlightBackground", H, soft, 0.9, 0.25);
  text("editorCodeLens.foreground editorGhostText.foreground", "editor.background", H, soft, 0.66, 0.52);
  text("editorInlayHint.foreground", "editorInlayHint.background", H, soft, 0.72, 0.48);
  text("errorForeground editorError.foreground", surfaces, 27, 0.16, 0.7, 0.52);
  text("editorWarning.foreground", linkBgs, 80, 0.12);
  text("editorInfo.foreground ports.iconRunningProcessForeground", linkBgs, H, chroma);
  const listBgs = "sideBar.background list.hoverBackground list.inactiveSelectionBackground";
  text("gitDecoration.addedResourceForeground gitDecoration.untrackedResourceForeground", listBgs, 145, 0.11);
  text("gitDecoration.modifiedResourceForeground", listBgs, 80, 0.11);
  text("gitDecoration.deletedResourceForeground gitDecoration.conflictingResourceForeground", listBgs, 27, 0.14);
  text("gitDecoration.ignoredResourceForeground", listBgs, H, soft, 0.62, 0.55);

  // Terminal colours, and the bracket pair colours, which are drawn on the editor.
  const termBgs = "terminal.background terminal.selectionBackground panel.background";
  const ansi: [string, number, number][] = [
    ["Red", 27, 0.15],
    ["Green", 145, 0.13],
    ["Yellow", 90, 0.12],
    ["Blue", 255, 0.13],
    ["Magenta", 325, 0.14],
    ["Cyan", 205, 0.1]
  ];
  for (const [name, h, c] of ansi) {
    text(`terminal.ansi${name}`, termBgs, h, c, 0.72, 0.5);
    text(`terminal.ansiBright${name}`, termBgs, h, c, 0.82, 0.42);
  }
  text("terminal.ansiBlack", termBgs, H, soft, 0.6, 0.25);
  text("terminal.ansiBrightBlack", termBgs, H, soft, 0.7, 0.45);
  text("terminal.ansiWhite", termBgs, H, soft, 0.85, 0.45);
  text("terminal.ansiBrightWhite", termBgs, H, soft, 0.97, 0.35);
  [0, 180, 30, -30, 150, 210].forEach((turn, i) =>
    text(`editorBracketHighlight.foreground${i + 1}`, editorBgs, H + turn, chroma)
  );
  text("editorBracketHighlight.unexpectedBracket.foreground", editorBgs, 27, 0.17);

  // ---- Syntax ----
  const codeBgs = [editor, line, selection, inactive, word, find, widget];
  const code = (h: number, c = chroma, darkL = 0.78, lightL = 0.48): string => readable(h, c, codeBgs, darkL, lightL);
  const plain = colors["editor.foreground"];
  const roles: Record<string, string> = {
    plain,
    operator: code(H, soft, 0.8, 0.4),
    comment: code(H, Math.min(tint * 0.4, 0.04), 0.66, 0.52),
    keyword: code(H),
    control: code(H + 30),
    function: code(H + 180),
    type: code(H - 30),
    string: code(H + 150),
    number: code(H + 210),
    variable: code(H + 30, chroma * 0.45, 0.86, 0.36),
    constant: code(H - 60),
    property: code(H - 30, chroma * 0.7, 0.83, 0.4),
    tag: code(H, chroma, 0.72, 0.42),
    selector: code(H + 180, chroma * 0.8, 0.82, 0.42),
    regexp: code(H + 120),
    escape: code(H + 180, chroma, 0.86, 0.42),
    invalid: code(27, 0.17, 0.7, 0.52),
    heading: code(H),
    italic: code(H + 30),
    inserted: code(145, 0.12),
    deleted: code(27, 0.14),
    changed: code(H)
  };
  const rules = Object.entries(SCOPES).map(([role, scopes]) => ({
    name: `${RULE_PREFIX}${base} ${mode}: ${role}`,
    scope: scopes.split("|"),
    settings: { foreground: roles[role] }
  }));

  return { base, mode, colors, rules, pairs };
}
