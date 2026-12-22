// The script that runs inside the Toolbox webview. It is a string so the panel needs no bundler and no
// remote files. Rules for editing it: no template literals and no dollar-brace sequences inside the string,
// and every piece of user data goes into the page with textContent, never innerHTML.

import { fuzzyScore, rankTools, relativeTime, isToolQuery, ToolMeta } from "./registry";
import type { Recipe } from "./recipes";
import { labClientSource } from "../lab/client";
import { pickerClientSource } from "../lab/pickerClient";
import { cronClientSource } from "./cronBuilder";

export interface ClientData {
  meta: ToolMeta[];
  initialTool: string;
  initialInput: string;
  favorites: string[];
  recent: string[];
  recipes: { saved: Recipe[]; builtIn: Recipe[] };
  initialRecipe?: Recipe;
  initialExtra?: string;
}

export function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

export function buildClientScript(data: ClientData): string {
  return String.raw`(function () {
  'use strict';
  var vscode = acquireVsCodeApi();
  var DATA = ${jsonForScript(data)};
  ${fuzzyScore.toString()}
  ${rankTools.toString()}
  ${relativeTime.toString()}
  ${isToolQuery.toString()}

  var meta = DATA.meta;
  var favorites = DATA.favorites.slice();
  var recent = DATA.recent.slice();
  var GROUP_ORDER = ['Magic', 'Format', 'Compare', 'Convert', 'Color', 'Data', 'Encode', 'Inspect', 'Generate', 'Text', 'Hash', 'Escape'];
  var ICONS = {
    check: 'M3 8.5l3.2 3L13 4.5',
    x: 'M4 4l8 8M12 4l-8 8',
    warn: 'M8 2l6.5 11.5h-13zM8 6.5v3M8 11.5v.1',
    info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.5v3.5M8 5v.1',
    star: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.5 4.2 13.6l.7-4.3-3.1-3 4.3-.6z',
    chev: 'M6 3.5l4.5 4.5L6 12.5',
    copy: 'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7',
    search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM11 11l3.5 3.5',
    up: 'M8 13V3M4 7l4-4 4 4',
    down: 'M8 3v10M4 9l4 4 4-4',
    plus: 'M8 3v10M3 8h10',
    wand: 'M3 13L11 5M10 2v3M8.5 3.5h3M13 7v2M12 8h2'
  };

  var $ = function (id) { return document.getElementById(id); };
  var input = $('input'), extra = $('extra'), picker = $('picker');
  var resultEl = $('result'), outTools = $('out-tools'), optionsEl = $('options');
  var work = $('work'), extraPane = $('extra-pane');
  var toolId = '', optState = {}, latest = null, timer = null, jsonMode = 'tree';
  var scrim = $('scrim'), barInput = $('bar-input'), barList = $('bar-list');
  var ranked = [], sel = 0, lastFocus = null;
  var recipes = DATA.recipes, recipeState = { name: '', picked: '', steps: [] }, stepOpen = {}, importOpen = false;
  var detectSeq = 0, detected = [], barFull = null, barPreview = '', hintSeq = 0, hintEl = $('hint');

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(name, filled) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'i');
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name]);
    if (filled) p.setAttribute('fill', 'currentColor');
    s.appendChild(p);
    return s;
  }
  function button(cls, label, iconName) {
    var b = el('button', cls);
    b.type = 'button';
    if (iconName) b.appendChild(icon(iconName));
    if (label) b.appendChild(document.createTextNode(label));
    return b;
  }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function current() { return meta.filter(function (t) { return t.id === toolId; })[0]; }
  function isFav(id) { return favorites.indexOf(id) >= 0; }
  function copy(text) { vscode.postMessage({ type: 'copy', text: text }); }

  // ---- Rail ----
  function railItem(t) {
    var b = button('item');
    b.setAttribute('aria-current', String(t.id === toolId));
    b.appendChild(el('span', 'name', t.label));
    if (isFav(t.id)) b.appendChild(icon('star', true));
    b.addEventListener('click', function () { choose(t.id, true); });
    return b;
  }
  function drawRail() {
    var rail = $('groups');
    rail.textContent = '';
    var favs = meta.filter(function (t) { return isFav(t.id); });
    if (favs.length) {
      rail.appendChild(el('h2', '', 'Favourites'));
      favs.forEach(function (t) { rail.appendChild(railItem(t)); });
    }
    var group = '';
    meta.slice().sort(function (a, b) { return GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group); }).forEach(function (t) {
      if (t.group !== group) { group = t.group; rail.appendChild(el('h2', '', group)); }
      rail.appendChild(railItem(t));
    });
  }

  // ---- Tool selection ----
  function drawOptions(t) {
    optionsEl.textContent = '';
    (t.options || []).forEach(function (o) {
      var wrap = el('div', 'opt');
      if (optState[t.id] === undefined) optState[t.id] = {};
      if (optState[t.id][o.id] === undefined) optState[t.id][o.id] = o['default'];
      if (o.type === 'choice') {
        wrap.appendChild(el('span', '', o.label));
        var seg = el('div', 'seg');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', o.label);
        o.choices.forEach(function (c) {
          var b = button('', c.label);
          b.setAttribute('aria-pressed', String(optState[t.id][o.id] === c.value));
          b.addEventListener('click', function () {
            optState[t.id][o.id] = c.value;
            Array.prototype.forEach.call(seg.children, function (x) { x.setAttribute('aria-pressed', 'false'); });
            b.setAttribute('aria-pressed', 'true');
            request(true);
          });
          seg.appendChild(b);
        });
        wrap.appendChild(seg);
      } else {
        var label = el('label', 'opt');
        var box = el('input');
        box.type = 'checkbox';
        box.checked = !!optState[t.id][o.id];
        box.addEventListener('change', function () { optState[t.id][o.id] = box.checked; request(true); });
        label.appendChild(box);
        label.appendChild(document.createTextNode(o.label));
        wrap = label;
      }
      optionsEl.appendChild(wrap);
    });
  }

  function choose(id, mark) {
    var t = meta.filter(function (x) { return x.id === id; })[0];
    if (!t) return;
    toolId = id;
    picker.value = id;
    $('title').textContent = t.label;
    var sub = $('sub');
    sub.textContent = '';
    sub.appendChild(el('span', 'tag', t.group));
    sub.appendChild(document.createTextNode(t.hint || 'Paste or type. The result updates as you type.'));
    input.placeholder = t.hint || 'Paste or type here.';
    var compare = t.group === 'Compare';
    var picking = id === 'color';
    var building = id === 'cron';
    var panel = picking || building;
    var wide = !panel && (compare || t.group === 'Color' || t.group === 'Data');
    work.classList.toggle('compare', wide);
    work.classList.toggle('solo', wide && !t.extra);
    work.classList.toggle('lab', wide && (t.group === 'Color' || t.group === 'Data'));
    work.classList.toggle('picking', panel);
    work.classList.toggle('building', building);
    $('cron-pane').hidden = !building;
    $('picker-pane').hidden = !picking;
    $('in-pane').hidden = panel;
    $('swap').hidden = panel;
    if (picking) paintPicker();
    if (building) paintCron();
    extraPane.hidden = !t.extra || panel;
    $('extra-title').textContent = t.extra || '';
    $('in-title').textContent = t.extra && !compare ? 'Input' : (compare ? t.hint : 'Input');
    $('again').hidden = !t.generator;
    $('fav').setAttribute('aria-pressed', String(isFav(id)));
    jsonMode = 'tree';
    if (id === 'recipe') drawRecipeBar(); else drawOptions(t);
    hintEl.hidden = true;
    drawRail();
    if (mark) {
      recent = [id].concat(recent.filter(function (r) { return r !== id; })).slice(0, 8);
      vscode.postMessage({ type: 'used', id: id });
    }
    request(true);
  }

  function request(now) {
    $('in-count').textContent = input.value.length + ' chars';
    clearTimeout(timer);
    timer = setTimeout(function () {
      var t = current();
      if (!t) return;
      if (toolId === 'recipe') { vscode.postMessage({ type: 'recipeRun', input: input.value, steps: recipeState.steps }); return; }
      vscode.postMessage({ type: 'transform', id: toolId, input: input.value.trim() ? input.value : toolId === 'color' ? PICKER_DEFAULT : toolId === 'cron' ? CRON_DEFAULT : input.value, extra: t.extra ? extra.value : '', options: optState[toolId] || {} });
    }, now ? 0 : 150);
  }

  // ---- Footer ----
  function setStatus(message, kind) {
    var m = $('msg');
    m.textContent = '';
    if (!message) { return; }
    m.className = 'msg ' + (kind || '');
    m.appendChild(icon(kind === 'err' ? 'x' : kind === 'okc' ? 'check' : 'info'));
    m.appendChild(document.createTextNode(message));
  }
  function setStats(r) {
    var parts = [];
    var count = r && r.steps !== undefined ? r.steps : r && r.view && r.view.kind === 'magic' ? r.view.steps.length : undefined;
    if (count !== undefined) parts.push(count + (count === 1 ? ' step' : ' steps'));
    if (r && r.ms !== undefined) parts.push(r.ms + ' ms');
    if (r && r.inputBytes !== undefined) parts.push('in ' + fmtBytes(r.inputBytes));
    if (r && r.outputBytes !== undefined) parts.push('out ' + fmtBytes(r.outputBytes));
    $('stats').textContent = parts.join('  |  ');
  }

  // ---- Result rendering ----
  function chipEl(cls, iconName, text) {
    var c = el('span', 'chip ' + cls);
    if (iconName) c.appendChild(icon(iconName));
    c.appendChild(document.createTextNode(text));
    return c;
  }
  function copyChip(label, value, canCopy) {
    var c = canCopy === false ? el('div', 'copychip') : button('copychip');
    c.appendChild(el('span', 'k', label));
    c.appendChild(el('span', 'v', value));
    if (canCopy !== false) {
      c.appendChild(icon('copy'));
      c.lastChild.setAttribute('class', 'i act');
      c.setAttribute('aria-label', 'Copy ' + label);
      c.addEventListener('click', function () { copy(value); });
    }
    return c;
  }
  function card(title, body, copyText) {
    var c = el('section', 'card');
    var h = el('h3');
    h.appendChild(el('span', '', title));
    if (copyText !== undefined) {
      var b = button('btn icon', '', 'copy');
      b.setAttribute('aria-label', 'Copy ' + title);
      b.addEventListener('click', function () { copy(copyText); });
      h.appendChild(b);
    }
    c.appendChild(h);
    var inner = el('div', 'body');
    inner.appendChild(body);
    c.appendChild(inner);
    return c;
  }
  function pre(text) { return el('pre', 'plain', text); }
  function showPlain(text) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    if (!text) { resultEl.appendChild(el('div', 'empty', 'The result appears here.')); return; }
    resultEl.appendChild(pre(text));
  }

  function showError(r) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var box = el('div', 'errbox');
    var head = el('div', 'head');
    head.appendChild(icon('x'));
    head.appendChild(document.createTextNode(r.location ? 'Line ' + r.location.line + ', column ' + r.location.column : 'Could not run'));
    box.appendChild(head);
    if (r.location) {
      var block = el('pre');
      r.location.context.forEach(function (c) {
        var ln = el('div', 'ln' + (c.n === r.location.line ? ' hit' : ''));
        ln.appendChild(el('span', 'g', String(c.n)));
        ln.appendChild(el('span', '', c.text));
        block.appendChild(ln);
        if (c.n === r.location.line) {
          var caret = el('div', 'ln');
          caret.appendChild(el('span', 'g', ''));
          caret.appendChild(el('span', 'caret', ' '.repeat(Math.max(0, Math.min(r.location.column - 1, 200))) + '^'));
          block.appendChild(caret);
        }
      });
      box.appendChild(block);
    }
    var msg = el('div', 'empty', r.message);
    box.appendChild(msg);
    resultEl.appendChild(box);
  }

  // JSON tree. Children are built when a node is opened, so big documents stay quick.
  var CHUNK = 100;
  function summary(v) { return Array.isArray(v) ? '[' + v.length + ']' : '{' + Object.keys(v).length + '}'; }
  function leaf(v) {
    var s;
    if (v === null) return el('span', 'z', 'null');
    if (typeof v === 'string') { s = el('span', 's'); s.textContent = JSON.stringify(v); return s; }
    if (typeof v === 'number') return el('span', 'n', String(v));
    return el('span', 'b', String(v));
  }
  function treeNode(key, v, depth, open) {
    var wrap = el('div');
    wrap.setAttribute('role', 'treeitem');
    var row = el('div', 'row');
    row.style.setProperty('--d', depth);
    var branch = v !== null && typeof v === 'object';
    var kids = null, btn = null;
    if (branch) {
      btn = button('tg', '', 'chev');
      btn.setAttribute('aria-label', 'Toggle ' + (key === null ? 'root' : key));
      btn.setAttribute('aria-expanded', 'false');
      row.appendChild(btn);
    } else {
      row.appendChild(el('span', 'tg'));
    }
    if (key !== null) {
      row.appendChild(el('span', 'k', typeof key === 'number' ? String(key) : JSON.stringify(key)));
      row.appendChild(el('span', 'p', ':'));
    }
    if (branch) row.appendChild(el('span', 'sum', summary(v)));
    else row.appendChild(leaf(v));
    wrap.appendChild(row);
    if (branch) {
      kids = el('div');
      kids.setAttribute('role', 'group');
      kids.hidden = true;
      wrap.appendChild(kids);
      var built = false;
      var setOpen = function (o, deep) {
        if (o && !built) {
          built = true;
          var keys = Array.isArray(v) ? v.map(function (_, i) { return i; }) : Object.keys(v);
          var shown = 0;
          var more = null;
          var addMore = function () {
            var end = Math.min(keys.length, shown + CHUNK);
            for (; shown < end; shown++) kids.appendChild(treeNode(keys[shown], v[keys[shown]], depth + 1, deep));
            if (more) more.remove();
            if (shown < keys.length) {
              more = button('more', 'Show ' + Math.min(CHUNK, keys.length - shown) + ' more of ' + (keys.length - shown));
              more.style.setProperty('--d', depth);
              more.addEventListener('click', addMore);
              kids.appendChild(more);
            }
          };
          addMore();
        }
        kids.hidden = !o;
        btn.setAttribute('aria-expanded', String(o));
      };
      btn.addEventListener('click', function () { setOpen(kids.hidden, false); });
      wrap.setOpen = setOpen;
      if (open) setOpen(true, open - 1 > 0 ? open - 1 : 0);
    }
    return wrap;
  }
  function showJson(r, tools) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var modes = el('div', 'seg');
    modes.setAttribute('role', 'group');
    modes.setAttribute('aria-label', 'View');
    ['tree', 'raw'].forEach(function (m) {
      var b = button('', m === 'tree' ? 'Tree' : 'Raw');
      b.setAttribute('aria-pressed', String(jsonMode === m));
      b.addEventListener('click', function () { jsonMode = m; render(latest); });
      modes.appendChild(b);
    });
    tools.appendChild(modes);
    if (jsonMode === 'raw') { resultEl.appendChild(pre(r.text)); return; }
    var tree = el('div', 'tree');
    tree.setAttribute('role', 'tree');
    var root = treeNode(null, r.view.value, 0, 3);
    tree.appendChild(root);
    var expand = button('btn', 'Expand');
    expand.addEventListener('click', function () { if (root.setOpen) { tree.removeChild(root); root = treeNode(null, r.view.value, 0, 6); tree.appendChild(root); } });
    var collapse = button('btn', 'Collapse');
    collapse.addEventListener('click', function () { tree.removeChild(root); root = treeNode(null, r.view.value, 0, 1); tree.appendChild(root); });
    tools.appendChild(expand);
    tools.appendChild(collapse);
    resultEl.appendChild(tree);
  }

  function showJwt(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var cards = el('div', 'cards');
    var top = el('div', 'chiprow');
    var st = v.status;
    var cls = st.state === 'expired' ? 'err' : st.state === 'valid-window' ? 'ok' : 'warn';
    top.appendChild(chipEl(cls, st.state === 'expired' ? 'x' : st.state === 'valid-window' ? 'check' : 'warn', st.label));
    top.appendChild(chipEl('warn', 'warn', v.signature.label));
    top.appendChild(chipEl('info', 'info', 'alg ' + v.alg));
    var status = el('div');
    status.appendChild(top);
    status.appendChild(el('p', 'sub', st.detail + ' ' + v.signature.detail));
    cards.appendChild(card('Status', status));
    cards.appendChild(card('Header', pre(JSON.stringify(v.header, null, 2)), JSON.stringify(v.header, null, 2)));
    cards.appendChild(card('Payload', pre(JSON.stringify(v.payload, null, 2)), JSON.stringify(v.payload, null, 2)));
    if (v.times.length) {
      var dl = el('dl', 'kv mono');
      v.times.forEach(function (t) {
        dl.appendChild(el('dt', '', t.claim));
        dl.appendChild(el('dd', '', t.iso + '  (' + t.relative + ')'));
      });
      cards.appendChild(card('Times', dl));
    }
    resultEl.appendChild(cards);
  }

  function showTimestamp(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var hero = el('div', 'hero');
    hero.appendChild(el('span', 'big', String(v.seconds)));
    hero.appendChild(el('span', 'rel', v.relative));
    hero.appendChild(chipEl('info', 'info', 'read as ' + v.unit));
    resultEl.appendChild(hero);
    var grid = el('div', 'zones');
    grid.appendChild(copyChip('Seconds', String(v.seconds)));
    grid.appendChild(copyChip('Millis', String(v.milliseconds)));
    grid.appendChild(copyChip('ISO 8601', v.iso));
    grid.appendChild(copyChip('Weekday', v.weekday + ' (UTC)', false));
    v.zones.forEach(function (z) { grid.appendChild(copyChip(z.zone, z.value)); });
    resultEl.appendChild(grid);
  }

  function showChips(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var box = el('div', 'cards');
    v.chips.forEach(function (c) { box.appendChild(copyChip(c.label, c.value, c.copy)); });
    resultEl.appendChild(box);
  }

  function showDiff(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var s = el('div', 'summary');
    if (!v.added && !v.removed) s.appendChild(chipEl('ok', 'check', 'No differences'));
    else {
      s.appendChild(chipEl('ok', '', '+ ' + v.added + ' added'));
      s.appendChild(chipEl('err', '', '- ' + v.removed + ' removed'));
    }
    resultEl.appendChild(s);
    var sbs = el('div', 'sbs');
    sbs.setAttribute('role', 'table');
    sbs.setAttribute('aria-label', 'Side by side differences');
    v.rows.forEach(function (row) {
      if (row.t === 'gap') { sbs.appendChild(el('div', 'gap', row.skipped + ' unchanged lines')); return; }
      var d = el('div', 'dr ' + row.t);
      d.setAttribute('role', 'row');
      var mark = { del: ['-', ''], add: ['', '+'], chg: ['-', '+'], eq: ['', ''] }[row.t];
      d.appendChild(el('span', 'g', row.l ? String(row.l.n) : ''));
      d.appendChild(el('span', 'm l', mark[0]));
      d.appendChild(el('span', 'c l', row.l ? row.l.text : ''));
      d.appendChild(el('span', 'g rt', row.r ? String(row.r.n) : ''));
      d.appendChild(el('span', 'm r', mark[1]));
      d.appendChild(el('span', 'c r', row.r ? row.r.text : ''));
      sbs.appendChild(d);
    });
    resultEl.appendChild(sbs);
  }

  function showJsonDiff(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var s = el('div', 'summary');
    if (!v.changes.length) s.appendChild(chipEl('ok', 'check', 'No differences'));
    else s.appendChild(chipEl('info', 'info', v.changes.length + (v.changes.length === 1 ? ' change' : ' changes')));
    resultEl.appendChild(s);
    if (!v.changes.length) return;
    var g = el('div', 'jd');
    g.appendChild(el('div', 'h', 'Path'));
    g.appendChild(el('div', 'h', 'Before'));
    g.appendChild(el('div', 'h', 'After'));
    v.changes.forEach(function (c) {
      var sign = c.kind === 'added' ? '+ ' : c.kind === 'removed' ? '- ' : '~ ';
      g.appendChild(el('div', '', sign + c.path + ' (' + c.kind + ')'));
      g.appendChild(el('div', c.from !== undefined ? 'd' : '', c.from !== undefined ? c.from : ''));
      g.appendChild(el('div', c.to !== undefined ? 'a' : '', c.to !== undefined ? c.to : ''));
    });
    resultEl.appendChild(g);
  }

  function render(r) {
    latest = r;
    outTools.textContent = '';
    if (!r) return;
    if (!r.ok) {
      showError(r);
      setStatus(r.message, 'err');
      setStats(r);
      return;
    }
    var v = r.view;
    if (!r.text) { showPlain(''); }
    else if (v && v.kind === 'json') showJson(r, outTools);
    else if (v && v.kind === 'jwt') showJwt(v);
    else if (v && v.kind === 'timestamp') showTimestamp(v);
    else if (v && v.kind === 'chips') showChips(v);
    else if (v && v.kind === 'magic') showMagic(v);
    else if (v && v.kind === 'diff') showDiff(v);
    else if (v && v.kind === 'jsondiff') showJsonDiff(v);
    else if (v && v.kind === 'bytes') showBytes(v);
    else if (v && v.kind === 'color') showColor(v);
    else if (v && v.kind === 'palette') showPalette(v);
    else if (v && v.kind === 'tokens') showTokens(v);
    else if (v && v.kind === 'table') showTable(v);
    else showPlain(r.text);
    $('out-count').textContent = r.text ? r.text.length + ' chars' : '';
    setStatus(r.text ? 'Ready' : 'Nothing to show yet', r.text ? 'okc' : '');
    setStats(r);
  }

  // ---- A decoded file ----
  function showBytes(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var cards = el('div', 'cards');
    var raw = atob(v.base64), data = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    var blob = new Blob([data]);
    var about = el('p', 'sub', v.label + ', ' + fmtBytes(v.size));
    var actions = el('div', 'actions');
    var save = button('btn primary', 'Save as file');
    save.addEventListener('click', function () { vscode.postMessage({ type: 'saveFile', data: v.base64, ext: v.ext }); });
    actions.appendChild(save);
    var body = el('div');
    body.appendChild(about);
    if (v.image) {
      var canvas = el('canvas', 'decoded');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', 'Decoded ' + v.label);
      body.appendChild(canvas);
      createImageBitmap(blob).then(function (bitmap) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        about.textContent = v.label + ', ' + bitmap.width + ' x ' + bitmap.height + ' pixels, ' + fmtBytes(v.size);
        bitmap.close();
      }, function () { canvas.remove(); about.textContent += '. The picture is damaged or incomplete, so there is no preview.'; });
      var pickFrom = button('btn', 'Pick colours from it');
      pickFrom.addEventListener('click', function () { choose('color', true); loadImage(blob); });
      actions.appendChild(pickFrom);
    }
    body.appendChild(actions);
    cards.appendChild(card('Decoded file', body));
    cards.appendChild(card('Bytes', pre(v.hexDump), v.hexDump));
    resultEl.appendChild(cards);
  }

  // ---- Magic view ----
  function toolById(id) { return meta.filter(function (t) { return t.id === id; })[0]; }
  function openToolWith(id, text, extraText) {
    input.value = text;
    extra.value = extraText || '';
    choose(id, true);
    input.focus();
  }
  function showMagic(v) {
    resultEl.className = 'result';
    resultEl.textContent = '';
    var cards = el('div', 'cards');
    var head = el('div');
    var chain = el('div', 'chain');
    if (!v.steps.length) chain.appendChild(chipEl('info', 'info', 'No layers found'));
    v.steps.forEach(function (s, i) {
      if (i) chain.appendChild(el('span', 'sep', '>'));
      chain.appendChild(chipEl('ok', 'check', s.op));
    });
    if (v.steps.length && v.finalKind === 'json') {
      chain.appendChild(el('span', 'sep', '>'));
      chain.appendChild(chipEl('info', 'info', 'JSON'));
    }
    head.appendChild(chain);
    head.appendChild(el('p', 'sub', v.note));
    cards.appendChild(card('Chain', head));
    v.steps.forEach(function (s, i) {
      var body = el('div');
      var open = button('btn', 'Open in ' + s.toolLabel);
      open.disabled = s.clipped;
      open.title = s.clipped ? 'This step is too long to hand over from here.' : 'Open the text this step started from in ' + s.toolLabel;
      open.addEventListener('click', function () { openToolWith(s.toolId, s.input, ''); });
      body.appendChild(pre(s.output));
      var bar = el('div', 'steprow');
      bar.appendChild(open);
      body.appendChild(bar);
      cards.appendChild(card((i + 1) + '. ' + s.op, body, s.clipped ? undefined : s.output));
    });
    resultEl.appendChild(cards);
  }

  // ---- Recipes ----
  function textBytes(s) { return new TextEncoder().encode(s).length; }
  function copySteps() {
    return recipeState.steps.map(function (s) {
      var o = { id: s.id, enabled: s.enabled !== false };
      if (s.extra) o.extra = s.extra;
      if (s.options) o.options = s.options;
      return o;
    });
  }
  function setRecipe(r, picked) {
    recipeState.name = r.name;
    recipeState.picked = picked || '';
    recipeState.steps = r.steps.map(function (s) {
      return { id: s.id, enabled: s.enabled !== false, extra: s.extra || '', options: s.options ? JSON.parse(JSON.stringify(s.options)) : undefined };
    });
    stepOpen = {};
  }
  function loadRecipe(value) {
    if (value === '') { setRecipe({ name: '', steps: [] }, ''); }
    else {
      var list = value.charAt(0) === 'b' ? recipes.builtIn : recipes.saved;
      var name = value.slice(2);
      var found = list.filter(function (r) { return r.name === name; })[0];
      if (!found) return;
      setRecipe(found, value);
      if (value.charAt(0) === 'b') recipeState.name = found.name + ' (copy)';
    }
    drawRecipeBar();
    request(true);
  }
  function field(tag, id, label) {
    var f = el(tag, 'field');
    f.id = id;
    f.setAttribute('aria-label', label);
    return f;
  }
  function drawRecipeBar() {
    optionsEl.textContent = '';
    var pick = field('select', 'rc-pick', 'Recipe');
    var none = el('option', '', 'New recipe');
    none.value = '';
    pick.appendChild(none);
    [['Built-in', 'b', recipes.builtIn], ['Saved', 's', recipes.saved]].forEach(function (g) {
      if (!g[2].length) return;
      var og = el('optgroup');
      og.label = g[0];
      g[2].forEach(function (r) { var o = el('option', '', r.name); o.value = g[1] + ':' + r.name; og.appendChild(o); });
      pick.appendChild(og);
    });
    pick.value = recipeState.picked;
    pick.addEventListener('change', function () { loadRecipe(pick.value); });
    optionsEl.appendChild(pick);

    var name = field('input', 'rc-name', 'Recipe name');
    name.type = 'text';
    name.maxLength = 60;
    name.placeholder = 'Recipe name';
    name.value = recipeState.name;
    name.addEventListener('input', function () { recipeState.name = name.value; });
    optionsEl.appendChild(name);

    var saved = recipeState.picked.charAt(0) === 's';
    var save = button('btn primary', 'Save');
    save.addEventListener('click', function () { vscode.postMessage({ type: 'recipeSave', name: recipeState.name, steps: copySteps() }); });
    var rename = button('btn', 'Rename');
    rename.disabled = !saved;
    rename.addEventListener('click', function () { vscode.postMessage({ type: 'recipeRename', from: recipeState.picked.slice(2), to: recipeState.name }); });
    var del = button('btn', 'Delete');
    del.disabled = !saved;
    del.addEventListener('click', function () { vscode.postMessage({ type: 'recipeDelete', name: recipeState.picked.slice(2) }); });
    var exp = button('btn', 'Export');
    exp.title = 'Copy the recipe as JSON text';
    exp.addEventListener('click', function () { vscode.postMessage({ type: 'recipeExport', name: recipeState.name || 'Recipe', steps: copySteps() }); });
    var imp = button('btn', 'Import');
    imp.title = 'Paste recipe JSON text';
    imp.addEventListener('click', function () { importOpen = !importOpen; request(true); });
    [save, rename, del, exp, imp].forEach(function (b) { optionsEl.appendChild(b); });

    var add = field('select', 'rc-add', 'Transform to add');
    var groups = {};
    meta.forEach(function (t) {
      if (t.id === 'recipe') return;
      (groups[t.group] = groups[t.group] || []).push(t);
    });
    GROUP_ORDER.forEach(function (g) {
      if (!groups[g]) return;
      var og = el('optgroup');
      og.label = g;
      groups[g].forEach(function (t) { var o = el('option', '', t.label); o.value = t.id; og.appendChild(o); });
      add.appendChild(og);
    });
    optionsEl.appendChild(add);
    var addBtn = button('btn', 'Add step', 'plus');
    addBtn.addEventListener('click', function () {
      recipeState.steps.push({ id: add.value, enabled: true, extra: '', options: undefined });
      request(true);
    });
    optionsEl.appendChild(addBtn);
  }

  function moveStep(i, to) {
    var s = recipeState.steps.splice(i, 1)[0];
    recipeState.steps.splice(to, 0, s);
    stepOpen = {};
    request(true);
  }

  function stepStatusChip(rs) {
    if (rs.status === 'ok') return chipEl('ok', 'check', rs.ms + ' ms, ' + rs.chars + ' chars');
    if (rs.status === 'error') return chipEl('err', 'x', 'Failed');
    if (rs.status === 'skipped') return chipEl('info', 'info', 'Skipped');
    return chipEl('', 'info', 'Not run');
  }

  function stepCard(rs, i) {
    var st = recipeState.steps[i];
    var t = toolById(st.id);
    var label = t ? t.label : st.id;
    var box = el('section', 'step' + (rs.status === 'error' ? ' bad' : '') + (st.enabled ? '' : ' off'));
    box.setAttribute('aria-label', 'Step ' + (i + 1) + ', ' + label);
    var head = el('div', 'shead');
    head.appendChild(el('span', 'n num', String(i + 1)));
    head.appendChild(el('span', 'nm', label));
    head.appendChild(stepStatusChip(rs));
    var ctl = el('span', 'ctl');
    var on = el('label', 'opt');
    var cb = el('input');
    cb.type = 'checkbox';
    cb.checked = st.enabled;
    cb.setAttribute('aria-label', 'Run step ' + (i + 1) + ': ' + label);
    cb.addEventListener('change', function () { st.enabled = cb.checked; request(true); });
    on.appendChild(cb);
    on.appendChild(document.createTextNode('On'));
    ctl.appendChild(on);
    var up = button('btn icon', '', 'up');
    up.setAttribute('aria-label', 'Move step ' + (i + 1) + ' up');
    up.disabled = i === 0;
    up.addEventListener('click', function () { moveStep(i, i - 1); });
    var down = button('btn icon', '', 'down');
    down.setAttribute('aria-label', 'Move step ' + (i + 1) + ' down');
    down.disabled = i === recipeState.steps.length - 1;
    down.addEventListener('click', function () { moveStep(i, i + 1); });
    var rm = button('btn icon', '', 'x');
    rm.setAttribute('aria-label', 'Remove step ' + (i + 1));
    rm.addEventListener('click', function () { recipeState.steps.splice(i, 1); stepOpen = {}; request(true); });
    [up, down, rm].forEach(function (b) { ctl.appendChild(b); });
    head.appendChild(ctl);
    box.appendChild(head);

    var fields = el('div', 'sfields');
    if (t && t.extra) {
      var x = el('input', 'field');
      x.type = 'text';
      x.placeholder = t.extra;
      x.value = st.extra || '';
      x.setAttribute('aria-label', 'Step ' + (i + 1) + ': ' + t.extra);
      x.setAttribute('data-k', 'x' + i);
      x.addEventListener('input', function () { st.extra = x.value; request(false); });
      fields.appendChild(x);
    }
    ((t && t.options) || []).forEach(function (o) {
      st.options = st.options || {};
      var val = st.options[o.id] === undefined ? o['default'] : st.options[o.id];
      if (o.type === 'choice') {
        var sel2 = el('select', 'field');
        sel2.setAttribute('aria-label', 'Step ' + (i + 1) + ': ' + o.label);
        o.choices.forEach(function (c) { var op = el('option', '', o.label + ': ' + c.label); op.value = c.value; sel2.appendChild(op); });
        sel2.value = String(val);
        sel2.addEventListener('change', function () { st.options[o.id] = sel2.value; request(true); });
        fields.appendChild(sel2);
      } else {
        var lab = el('label', 'opt');
        var box2 = el('input');
        box2.type = 'checkbox';
        box2.checked = !!val;
        box2.addEventListener('change', function () { st.options[o.id] = box2.checked; request(true); });
        lab.appendChild(box2);
        lab.appendChild(document.createTextNode(o.label));
        fields.appendChild(lab);
      }
    });
    if (fields.children.length) box.appendChild(fields);

    if (rs.status === 'error') {
      var err = el('div', 'serr');
      err.appendChild(icon('x'));
      err.appendChild(document.createTextNode(rs.message));
      box.appendChild(err);
    } else if (rs.status === 'ok') {
      var tog = button('tog', 'Output');
      var shown = !!stepOpen[i];
      tog.setAttribute('aria-expanded', String(shown));
      tog.insertBefore(icon('chev'), tog.firstChild);
      var out = el('div', 'sout');
      out.hidden = !shown;
      out.appendChild(pre(rs.output || '(empty)'));
      if (rs.truncated) out.appendChild(el('div', 'sub', 'Showing the first ' + rs.output.length + ' of ' + rs.chars + ' characters.'));
      tog.addEventListener('click', function () {
        stepOpen[i] = !stepOpen[i];
        tog.setAttribute('aria-expanded', String(!!stepOpen[i]));
        out.hidden = !stepOpen[i];
      });
      box.appendChild(tog);
      box.appendChild(out);
    }
    return box;
  }

  function renderRecipe(run) {
    var ae = document.activeElement;
    var key = ae && ae.getAttribute ? ae.getAttribute('data-k') : null;
    var pos = ae && ae.selectionStart !== undefined ? ae.selectionStart : null;
    outTools.textContent = '';
    resultEl.className = 'result';
    resultEl.textContent = '';
    latest = { ok: run.ok, text: run.output, message: run.message || '', ms: run.totalMs, steps: run.steps.length, inputBytes: textBytes(input.value), outputBytes: textBytes(run.output) };
    var list = el('div', 'cards');
    if (importOpen) {
      var body = el('div', 'importbox');
      var ta = el('textarea');
      ta.id = 'rc-import';
      ta.rows = 6;
      ta.spellcheck = false;
      ta.placeholder = 'Paste recipe JSON here';
      ta.setAttribute('aria-label', 'Recipe JSON');
      var go = button('btn primary', 'Import recipe');
      go.addEventListener('click', function () { vscode.postMessage({ type: 'recipeImport', text: ta.value }); });
      var cancel = button('btn', 'Cancel');
      cancel.addEventListener('click', function () { importOpen = false; request(true); });
      var row = el('div', 'steprow');
      row.appendChild(go);
      row.appendChild(cancel);
      body.appendChild(ta);
      body.appendChild(row);
      list.appendChild(card('Import a recipe', body));
    }
    if (!recipeState.steps.length) {
      list.appendChild(el('div', 'empty', 'Add a step to build a recipe, or pick a built-in one above. Steps run top to bottom and each feeds the next.'));
    }
    run.steps.forEach(function (rs, i) { list.appendChild(stepCard(rs, i)); });
    if (recipeState.steps.length) {
      var fin = el('div');
      var summary = el('div', 'chiprow');
      if (run.ok) summary.appendChild(chipEl('ok', 'check', 'Recipe finished'));
      else summary.appendChild(chipEl('err', 'x', 'Stopped at step ' + (run.failedAt + 1)));
      fin.appendChild(summary);
      fin.appendChild(pre(run.output || '(empty)'));
      list.appendChild(card(run.ok ? 'Result' : 'Last good output', fin, run.output));
    }
    resultEl.appendChild(list);
    $('out-count').textContent = run.output ? run.output.length + ' chars' : '';
    if (run.ok) setStatus('Ran ' + run.steps.filter(function (s) { return s.status === 'ok'; }).length + ' of ' + run.steps.length + ' steps', 'okc');
    else setStatus('Step ' + (run.failedAt + 1) + ' failed: ' + run.message, 'err');
    setStats(latest);
    if (key) {
      var again = resultEl.querySelector('[data-k="' + key + '"]');
      if (again) { again.focus(); if (pos !== null && again.setSelectionRange) again.setSelectionRange(pos, pos); }
    }
  }

  // ---- Suggestion strip ----
  function showHint(text, actionLabel, action) {
    hintEl.textContent = '';
    hintEl.appendChild(icon('info'));
    hintEl.appendChild(el('span', 'ht', text));
    var go = button('btn primary', actionLabel);
    go.addEventListener('click', function () { hintEl.hidden = true; action(); });
    var no = button('btn icon', '', 'x');
    no.setAttribute('aria-label', 'Dismiss suggestion');
    no.addEventListener('click', function () { hintEl.hidden = true; });
    hintEl.appendChild(go);
    hintEl.appendChild(no);
    hintEl.hidden = false;
  }
  function applyCandidate(d, text) {
    openToolWith(d.toolId, d.input !== undefined ? d.input : text, d.extra);
  }
  function onDetected(msg) {
    if (msg.target === 'bar') {
      if (msg.seq !== detectSeq || !barOpen()) return;
      detected = msg.candidates;
      sel = 0;
      drawBar();
    } else if (msg.seq === hintSeq && msg.candidates.length) {
      var d = msg.candidates[0];
      if (d.confidence >= 0.75 && d.toolId !== toolId) {
        var text = input.value;
        showHint('Looks like: ' + d.reason + '.', 'Open ' + d.label, function () { applyCandidate(d, text); });
      }
    }
  }
  ${labClientSource()}
  ${pickerClientSource()}
  ${cronClientSource()}

  // ---- Command bar ----
  function barOpen() { return !scrim.hidden; }
  function openBar() {
    lastFocus = document.activeElement;
    scrim.hidden = false;
    barInput.value = '';
    sel = 0;
    barFull = null;
    detected = [];
    detectSeq++;
    drawBar();
    barInput.focus();
  }
  function closeBar(restore) {
    scrim.hidden = true;
    if (restore && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function drawBar() {
    var text = barText();
    var query = barFull !== null || text.length > 40 ? '' : barInput.value;
    var found = detected.map(function (d) { return { tool: toolById(d.toolId), section: 'Detected', det: d }; }).filter(function (x) { return x.tool; });
    ranked = found.concat(rankTools(meta, query, favorites, recent));
    if (sel >= ranked.length) sel = Math.max(0, ranked.length - 1);
    barList.textContent = '';
    var section = '';
    ranked.forEach(function (r, i) {
      if (r.section !== section) {
        section = r.section;
        var h = el('li', 'sec', section);
        h.setAttribute('role', 'presentation');
        barList.appendChild(h);
      }
      var li = el('li', 'opt');
      li.id = 'opt-' + i;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === sel));
      if (r.det) {
        li.appendChild(el('span', 'nm', 'Detected: ' + r.det.reason));
        li.appendChild(el('span', 'tag', r.tool.label));
        li.appendChild(el('span', 'hn', Math.round(r.det.confidence * 100) + '% sure'));
      } else {
        li.appendChild(el('span', 'nm', r.tool.label));
        li.appendChild(el('span', 'tag', r.tool.group));
        li.appendChild(el('span', 'hn', r.tool.hint || ''));
      }
      if (isFav(r.tool.id)) li.appendChild(icon('star', true));
      li.addEventListener('mousemove', function () { if (sel !== i) { sel = i; markSel(false); } });
      li.addEventListener('click', function () { openRanked(i); });
      barList.appendChild(li);
    });
    if (!ranked.length) barList.appendChild(el('li', 'none', 'No tool matches "' + barInput.value.slice(0, 60) + '".'));
    barInput.setAttribute('aria-activedescendant', ranked.length ? 'opt-' + sel : '');
  }
  function markSel(scroll) {
    Array.prototype.forEach.call(barList.querySelectorAll('.opt'), function (n, i) { n.setAttribute('aria-selected', String(i === sel)); });
    barInput.setAttribute('aria-activedescendant', 'opt-' + sel);
    var n = $('opt-' + sel);
    if (scroll && n && n.scrollIntoView) n.scrollIntoView({ block: 'nearest' });
  }
  function openRanked(i) {
    if (!ranked[i]) return;
    var r = ranked[i];
    var text = barText();
    closeBar(false);
    // Detected rows, and any tool picked after pasting text, take the pasted text with them.
    if (r.det) openToolWith(r.tool.id, r.det.input !== undefined ? r.det.input : text, r.det.extra);
    else if (barFull !== null) openToolWith(r.tool.id, text, '');
    else { choose(r.tool.id, true); input.focus(); }
  }
  function toggleFav(id) {
    favorites = isFav(id) ? favorites.filter(function (f) { return f !== id; }) : favorites.concat([id]);
    vscode.postMessage({ type: 'toggleFavorite', id: id });
    $('fav').setAttribute('aria-pressed', String(isFav(toolId)));
    drawRail();
  }
  function barText() { return barFull !== null ? barFull : barInput.value; }
  function onBarInput() {
    if (barFull !== null && barInput.value !== barPreview) barFull = null;
    var text = barText();
    sel = 0;
    detected = [];
    detectSeq++;
    if (text.trim().length > 3 && !isToolQuery(text, meta)) vscode.postMessage({ type: 'detect', text: text, seq: detectSeq, target: 'bar' });
    drawBar();
  }
  barInput.addEventListener('input', onBarInput);
  // A single-line box would flatten pasted lines, so pasted multi-line text is kept whole and shown as a preview.
  barInput.addEventListener('paste', function (e) {
    var t = e.clipboardData && e.clipboardData.getData('text');
    if (!t || (t.length <= 120 && !/[\r\n]/.test(t))) return;
    e.preventDefault();
    var line = t.split(/\r?\n/)[0];
    barFull = t;
    barPreview = line.slice(0, 60) + '  ... (' + t.length + ' chars pasted)';
    barInput.value = barPreview;
    onBarInput();
  });
  barInput.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (ranked.length) { sel = (sel + 1) % ranked.length; markSel(true); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (ranked.length) { sel = (sel - 1 + ranked.length) % ranked.length; markSel(true); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (e.ctrlKey || e.metaKey) { if (ranked[sel]) { toggleFav(ranked[sel].tool.id); drawBar(); } } else openRanked(sel); }
    else if (e.key === 'Escape') { e.preventDefault(); closeBar(true); }
    else if (e.key === 'Tab') { e.preventDefault(); }
  });
  scrim.addEventListener('mousedown', function (e) { if (e.target === scrim) closeBar(true); });
  $('finder').addEventListener('click', openBar);

  function typing(t) {
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (barOpen()) closeBar(true); else openBar();
    } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !typing(e.target) && !barOpen()) {
      e.preventDefault();
      openBar();
    }
  });

  // ---- Wiring ----
  input.addEventListener('input', function () { request(false); });
  input.addEventListener('paste', function () {
    setTimeout(function () {
      if (input.value.trim().length < 4) return;
      hintSeq++;
      vscode.postMessage({ type: 'detect', text: input.value, seq: hintSeq, target: 'hint' });
    }, 0);
  });
  extra.addEventListener('input', function () { request(false); });
  picker.addEventListener('change', function () { choose(picker.value, true); });
  $('again').addEventListener('click', function () { request(true); });
  $('fav').addEventListener('click', function () { toggleFav(toolId); });
  $('swap').addEventListener('click', function () {
    if (!latest || !latest.ok) { setStatus('Nothing to swap: the result is an error.', 'err'); return; }
    if (latest.view && latest.view.kind === 'bytes') { setStatus('The result is a file, not text. Use Save as file.', 'err'); return; }
    input.value = latest.text;
    request(true);
  });
  $('clear').addEventListener('click', function () { input.value = ''; extra.value = ''; if (toolId === 'cron') paintCron(); request(true); input.focus(); });
  $('copy').addEventListener('click', function () {
    if (!latest || !latest.ok || !latest.text) { setStatus('Nothing to copy yet.', 'err'); return; }
    copy(latest.text);
  });
  $('replace').addEventListener('click', function () {
    if (!latest || !latest.ok) { setStatus('Fix the error before replacing.', 'err'); return; }
    if (latest.view && latest.view.kind === 'bytes') { setStatus('The result is a file, not text. Use Save as file.', 'err'); return; }
    vscode.postMessage({ type: 'replace', text: latest.text });
  });

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (msg.type === 'result') render(msg.result);
    else if (msg.type === 'recipeResult') { if (toolId === 'recipe') renderRecipe(msg.run); }
    else if (msg.type === 'recipes') {
      recipes = msg.recipes;
      if (msg.select) recipeState.picked = 's:' + msg.select;
      else if (recipeState.picked.charAt(0) === 's' && !recipes.saved.some(function (r) { return 's:' + r.name === recipeState.picked; })) recipeState.picked = '';
      if (toolId === 'recipe') drawRecipeBar();
    }
    else if (msg.type === 'recipeImported') { setRecipe(msg.recipe, ''); importOpen = false; if (toolId === 'recipe') { drawRecipeBar(); request(true); } else choose('recipe', true); }
    else if (msg.type === 'detected') onDetected(msg);
    else if (msg.type === 'clipboardHint') showHint('The clipboard looks like ' + msg.reason + '.', 'Use clipboard', function () { vscode.postMessage({ type: 'useClipboard' }); });
    else if (msg.type === 'status') setStatus(msg.message, msg.error ? 'err' : 'okc');
    else if (msg.type === 'state') { favorites = msg.favorites; recent = msg.recent; drawRail(); $('fav').setAttribute('aria-pressed', String(isFav(toolId))); }
    else if (msg.type === 'init') {
      if (msg.input !== undefined) input.value = msg.input;
      if (msg.extra !== undefined) extra.value = msg.extra;
      if (msg.recipe) { setRecipe(msg.recipe, ''); choose('recipe', true); }
      else if (msg.tool) choose(msg.tool, true); else { if (toolId === 'cron') paintCron(); request(true); }
    }
  });

  input.value = DATA.initialInput;
  extra.value = DATA.initialExtra || '';
  if (DATA.initialRecipe) setRecipe(DATA.initialRecipe, '');
  initPicker();
  initCron();
  choose(DATA.initialTool, false);
  if (toolId !== 'color' && toolId !== 'cron') input.focus();
})();`;
}
