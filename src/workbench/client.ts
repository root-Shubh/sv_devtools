// The script that runs inside the Toolbox webview. It is a string so the panel needs no bundler and no
// remote files. Rules for editing it: no template literals and no dollar-brace sequences inside the string,
// and every piece of user data goes into the page with textContent, never innerHTML.

import { fuzzyScore, rankTools, relativeTime, ToolMeta } from "./registry";
import { labClientSource } from "../lab/client";

export interface ClientData {
  meta: ToolMeta[];
  initialTool: string;
  initialInput: string;
  favorites: string[];
  recent: string[];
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

  var meta = DATA.meta;
  var favorites = DATA.favorites.slice();
  var recent = DATA.recent.slice();
  var GROUP_ORDER = ['Format', 'Compare', 'Convert', 'Color', 'Data', 'Encode', 'Inspect', 'Generate', 'Text', 'Hash', 'Escape'];
  var ICONS = {
    check: 'M3 8.5l3.2 3L13 4.5',
    x: 'M4 4l8 8M12 4l-8 8',
    warn: 'M8 2l6.5 11.5h-13zM8 6.5v3M8 11.5v.1',
    info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.5v3.5M8 5v.1',
    star: 'M8 1.8l1.9 3.9 4.3.6-3.1 3 .7 4.3L8 11.5 4.2 13.6l.7-4.3-3.1-3 4.3-.6z',
    chev: 'M6 3.5l4.5 4.5L6 12.5',
    copy: 'M5.5 5.5h7v8h-7zM3.5 10.5v-8h7',
    search: 'M7 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM11 11l3.5 3.5'
  };

  var $ = function (id) { return document.getElementById(id); };
  var input = $('input'), extra = $('extra'), picker = $('picker');
  var resultEl = $('result'), outTools = $('out-tools'), optionsEl = $('options');
  var work = $('work'), extraPane = $('extra-pane');
  var toolId = '', optState = {}, latest = null, timer = null, jsonMode = 'tree';
  var scrim = $('scrim'), barInput = $('bar-input'), barList = $('bar-list');
  var ranked = [], sel = 0, lastFocus = null;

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
    var wide = compare || t.group === 'Color' || t.group === 'Data';
    work.classList.toggle('compare', wide);
    work.classList.toggle('solo', wide && !t.extra);
    work.classList.toggle('lab', t.group === 'Color' || t.group === 'Data');
    extraPane.hidden = !t.extra;
    $('extra-title').textContent = t.extra || '';
    $('in-title').textContent = t.extra && !compare ? 'Input' : (compare ? t.hint : 'Input');
    $('again').hidden = !t.generator;
    $('fav').setAttribute('aria-pressed', String(isFav(id)));
    jsonMode = 'tree';
    drawOptions(t);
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
      vscode.postMessage({ type: 'transform', id: toolId, input: input.value, extra: t.extra ? extra.value : '', options: optState[toolId] || {} });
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
    else if (v && v.kind === 'diff') showDiff(v);
    else if (v && v.kind === 'jsondiff') showJsonDiff(v);
    else if (v && v.kind === 'color') showColor(v);
    else if (v && v.kind === 'palette') showPalette(v);
    else if (v && v.kind === 'tokens') showTokens(v);
    else if (v && v.kind === 'table') showTable(v);
    else showPlain(r.text);
    $('out-count').textContent = r.text ? r.text.length + ' chars' : '';
    setStatus(r.text ? 'Ready' : 'Nothing to show yet', r.text ? 'okc' : '');
    setStats(r);
  }

  ${labClientSource()}

  // ---- Command bar ----
  function barOpen() { return !scrim.hidden; }
  function openBar() {
    lastFocus = document.activeElement;
    scrim.hidden = false;
    barInput.value = '';
    sel = 0;
    drawBar();
    barInput.focus();
  }
  function closeBar(restore) {
    scrim.hidden = true;
    if (restore && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function drawBar() {
    ranked = rankTools(meta, barInput.value, favorites, recent);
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
      li.appendChild(el('span', 'nm', r.tool.label));
      li.appendChild(el('span', 'tag', r.tool.group));
      li.appendChild(el('span', 'hn', r.tool.hint || ''));
      if (isFav(r.tool.id)) li.appendChild(icon('star', true));
      li.addEventListener('mousemove', function () { if (sel !== i) { sel = i; markSel(false); } });
      li.addEventListener('click', function () { pick(i); });
      barList.appendChild(li);
    });
    if (!ranked.length) barList.appendChild(el('li', 'none', 'No tool matches "' + barInput.value + '".'));
    barInput.setAttribute('aria-activedescendant', ranked.length ? 'opt-' + sel : '');
  }
  function markSel(scroll) {
    Array.prototype.forEach.call(barList.querySelectorAll('.opt'), function (n, i) { n.setAttribute('aria-selected', String(i === sel)); });
    barInput.setAttribute('aria-activedescendant', 'opt-' + sel);
    var n = $('opt-' + sel);
    if (scroll && n && n.scrollIntoView) n.scrollIntoView({ block: 'nearest' });
  }
  function pick(i) {
    if (!ranked[i]) return;
    var id = ranked[i].tool.id;
    closeBar(false);
    choose(id, true);
    input.focus();
  }
  function toggleFav(id) {
    favorites = isFav(id) ? favorites.filter(function (f) { return f !== id; }) : favorites.concat([id]);
    vscode.postMessage({ type: 'toggleFavorite', id: id });
    $('fav').setAttribute('aria-pressed', String(isFav(toolId)));
    drawRail();
  }
  barInput.addEventListener('input', function () { sel = 0; drawBar(); });
  barInput.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (ranked.length) { sel = (sel + 1) % ranked.length; markSel(true); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (ranked.length) { sel = (sel - 1 + ranked.length) % ranked.length; markSel(true); } }
    else if (e.key === 'Enter') { e.preventDefault(); if (e.ctrlKey || e.metaKey) { if (ranked[sel]) { toggleFav(ranked[sel].tool.id); drawBar(); } } else pick(sel); }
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
  extra.addEventListener('input', function () { request(false); });
  picker.addEventListener('change', function () { choose(picker.value, true); });
  $('again').addEventListener('click', function () { request(true); });
  $('fav').addEventListener('click', function () { toggleFav(toolId); });
  $('swap').addEventListener('click', function () {
    if (!latest || !latest.ok) { setStatus('Nothing to swap: the result is an error.', 'err'); return; }
    input.value = latest.text;
    request(true);
  });
  $('clear').addEventListener('click', function () { input.value = ''; extra.value = ''; request(true); input.focus(); });
  $('copy').addEventListener('click', function () {
    if (!latest || !latest.ok || !latest.text) { setStatus('Nothing to copy yet.', 'err'); return; }
    copy(latest.text);
  });
  $('replace').addEventListener('click', function () {
    if (!latest || !latest.ok) { setStatus('Fix the error before replacing.', 'err'); return; }
    vscode.postMessage({ type: 'replace', text: latest.text });
  });

  window.addEventListener('message', function (event) {
    var msg = event.data;
    if (msg.type === 'result') render(msg.result);
    else if (msg.type === 'status') setStatus(msg.message, msg.error ? 'err' : 'okc');
    else if (msg.type === 'state') { favorites = msg.favorites; recent = msg.recent; drawRail(); $('fav').setAttribute('aria-pressed', String(isFav(toolId))); }
    else if (msg.type === 'init') {
      if (msg.input) input.value = msg.input;
      if (msg.tool) choose(msg.tool, true); else request(true);
    }
  });

  input.value = DATA.initialInput;
  choose(DATA.initialTool, false);
  input.focus();
})();`;
}
