// The part of the Toolbox webview script that draws the Color and Data Lab views. It runs inside the
// same function scope as the main script (see workbench/client.ts) and uses its helpers: el, icon,
// button, chipEl, copyChip, card, copy, resultEl, input, request, setStatus. Same rules as that file:
// no template literals and no dollar-brace sequences inside the string, and every piece of user data
// goes into the page with textContent, never innerHTML.

import { tableToCsv, tableToJson, tableToMarkdown } from "./table";

export function labClientSource(): string {
  return String.raw`
  // ---- Color and Data Lab ----
  ${tableToCsv.toString()}
  ${tableToJson.toString()}
  ${tableToMarkdown.toString()}
  ICONS.up = 'M4 9.5l4-4 4 4';
  ICONS.down = 'M4 6.5l4 4 4-4';
  ICONS.wand = 'M3 13l7-7M9.5 3v2.5M8.25 4.25h2.5M12.5 7v2M11.5 8h2';
  var LAB_VIEWS = {};

  function swatchEl(hex, cls) {
    var s = el('span', 'swatch' + (cls ? ' ' + cls : ''));
    s.style.background = hex;
    s.setAttribute('aria-hidden', 'true');
    return s;
  }
  function verdict(ok, label) {
    return chipEl(ok ? 'ok' : 'err', ok ? 'check' : 'x', label + (ok ? ': pass' : ': fail'));
  }
  function sample(fg, bg) {
    var s = el('span', 'sample', 'Aa');
    s.style.color = fg;
    s.style.background = bg;
    s.setAttribute('aria-hidden', 'true');
    return s;
  }
  function ratioText(r) { return (Math.round(r * 100) / 100).toFixed(2) + ':1'; }
  function clearResult() { resultEl.className = 'result'; resultEl.textContent = ''; }
  function tabs(label, items, current, onPick) {
    var seg = el('div', 'seg');
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', label);
    items.forEach(function (it) {
      var b = button('', it.label);
      b.setAttribute('aria-pressed', String(it.id === current));
      b.addEventListener('click', function () { onPick(it.id); });
      seg.appendChild(b);
    });
    return seg;
  }

  // ---- Color ----
  function showColor(v) {
    syncPicker(v);
    clearResult();
    var cards = el('div', 'cards');
    var hero = el('div', 'lab-hero');
    var big = el('div', 'bigswatch');
    big.style.background = v.swatch;
    big.setAttribute('role', 'img');
    big.setAttribute('aria-label', 'Colour ' + v.hex);
    hero.appendChild(big);
    var meta = el('div', 'lab-meta');
    meta.appendChild(el('div', 'lab-hex mono', v.hex));
    var nm = el('div', 'lab-sub');
    nm.appendChild(swatchEl(v.name.hex, 'sm'));
    nm.appendChild(document.createTextNode(v.name.exact ? v.name.name + ' (CSS name)' : 'Nearest named colour: ' + v.name.name + ' ' + v.name.hex + ', Delta E ' + v.name.deltaE));
    meta.appendChild(nm);
    hero.appendChild(meta);
    cards.appendChild(hero);

    var grid = el('div', 'zones convgrid');
    v.formats.forEach(function (f) { grid.appendChild(copyChip(f.label, f.value)); });
    cards.appendChild(card('Conversions', grid));

    var rows = el('div', 'crows');
    v.contrasts.forEach(function (c) {
      var d = c.verdicts;
      var row = el('div', 'crow');
      row.appendChild(sample(c.fg, c.bg));
      var lab = el('div', 'clabel');
      lab.appendChild(el('div', '', c.label));
      lab.appendChild(el('div', 'num ratio', ratioText(d.ratio)));
      row.appendChild(lab);
      var chips = el('div', 'chiprow');
      chips.appendChild(verdict(d.aaText, 'AA text'));
      chips.appendChild(verdict(d.aaaText, 'AAA text'));
      chips.appendChild(verdict(d.aaLarge, 'AA large text'));
      chips.appendChild(verdict(d.ui, 'UI parts'));
      row.appendChild(chips);
      rows.appendChild(row);
    });
    var note = el('p', 'sub', 'AA text needs 4.5:1, AAA text 7:1, large text 3:1 (AAA 4.5:1), icons and borders 3:1.' + (v.customBackground ? '' : ' Choose Background above the picker to test your own.'));
    var cbody = el('div');
    cbody.appendChild(rows);
    cbody.appendChild(note);
    cards.appendChild(card('Contrast (WCAG 2)', cbody));

    var ramp = el('div', 'ramp');
    v.ramp.forEach(function (r) {
      var b = button('rstep');
      b.setAttribute('aria-label', 'Copy ' + r.hex + ', step ' + r.label + (r.isBase ? ', closest to your colour' : ''));
      b.appendChild(swatchEl(r.hex, 'tile'));
      b.appendChild(el('span', 'rl num', r.label));
      b.appendChild(el('span', 'rh mono', r.hex));
      if (r.isBase) b.appendChild(el('span', 'rb', 'base'));
      b.addEventListener('click', function () { copy(r.hex); });
      ramp.appendChild(b);
    });
    cards.appendChild(card('Tints and shades', ramp, v.ramp.map(function (r) { return r.hex; }).join('\n')));

    var cvd = el('div', 'cvd');
    v.cvd.forEach(function (c) {
      var item = el('div', 'cvditem');
      item.appendChild(swatchEl(c.hex, 'tile'));
      item.appendChild(el('span', 'rl', c.label));
      item.appendChild(el('span', 'rh mono', c.hex));
      cvd.appendChild(item);
    });
    var cvdBody = el('div');
    cvdBody.appendChild(cvd);
    cvdBody.appendChild(el('p', 'sub', 'Simulated with the Machado, Oliveira and Fernandes (2009) model at full severity.'));
    cards.appendChild(card('Colour vision', cvdBody));
    resultEl.appendChild(cards);
  }
  LAB_VIEWS.color = showColor;

  // ---- Palette ----
  var palTab = { matrix: 'normal', exp: 'css' };
  var STATUS_ICON = { pass: 'check', warn: 'warn', fail: 'x', info: 'info' };
  var STATUS_CLASS = { pass: 'ok', warn: 'warn', fail: 'err', info: 'info' };
  var STATUS_WORD = { pass: 'Pass', warn: 'Warn', fail: 'Fail', info: 'Info' };
  function statusChip(s) { return chipEl(STATUS_CLASS[s], STATUS_ICON[s], STATUS_WORD[s]); }

  function matrixTable(v, kind) {
    var m = v.matrices[kind];
    var limit = kind === 'normal' ? v.thresholds.normal : v.thresholds.cvd;
    var judged = v.purpose === 'categorical' && kind !== 'tritan';
    var wrap = el('div', 'mwrap');
    var t = el('table', 'matrix');
    t.setAttribute('aria-label', 'Delta E between every pair, ' + kind + ' vision');
    var head = el('tr');
    head.appendChild(el('th'));
    v.entries.forEach(function (e, i) {
      var th = el('th');
      th.scope = 'col';
      th.appendChild(swatchEl(e.hex, 'sm'));
      th.appendChild(el('span', 'num', String(i + 1)));
      head.appendChild(th);
    });
    t.appendChild(head);
    m.forEach(function (row, i) {
      var tr = el('tr');
      var th = el('th');
      th.scope = 'row';
      th.appendChild(swatchEl(v.entries[i].hex, 'sm'));
      th.appendChild(el('span', 'num', String(i + 1)));
      tr.appendChild(th);
      row.forEach(function (d, j) {
        var td = el('td', 'num');
        var low = judged && i !== j && d < limit;
        var adjacent = Math.abs(i - j) === 1;
        td.textContent = i === j ? '' : d.toFixed(1) + (low ? ' !' : '');
        if (i === j) td.classList.add('diag');
        else {
          var pct = Math.round(Math.min(1, d / 40) * 55);
          td.style.background = 'color-mix(in srgb, var(--tb-accent) ' + pct + '%, transparent)';
        }
        if (adjacent) td.classList.add('adj');
        if (low) { td.classList.add('low'); td.title = 'Below ' + limit + ': hard to tell apart'; }
        tr.appendChild(td);
      });
      t.appendChild(tr);
    });
    wrap.appendChild(t);
    return wrap;
  }

  function showPalette(v) {
    clearResult();
    var cards = el('div', 'cards');
    var a = v.analysis;
    var top = el('div', 'chiprow');
    top.appendChild(statusChip(a.overall));
    top.appendChild(chipEl('info', '', v.purpose + ', ' + v.mode + ' mode'));
    top.appendChild(chipEl('info', '', 'surface ' + v.surface));
    var summary = el('div', 'summary');
    summary.appendChild(top);
    resultEl.appendChild(summary);

    // Colours
    var ct = el('table', 'ptable');
    var head = el('tr');
    ['', '#', 'Name', 'Colour', 'L', 'C', 'Hue', 'On surface'].forEach(function (h) { var th = el('th', '', h); th.scope = 'col'; head.appendChild(th); });
    ct.appendChild(head);
    v.entries.forEach(function (e, i) {
      var tr = el('tr');
      var c0 = el('td'); c0.appendChild(swatchEl(e.hex, 'tile')); tr.appendChild(c0);
      tr.appendChild(el('td', 'num', String(i + 1)));
      tr.appendChild(el('td', '', e.name || ''));
      tr.appendChild(el('td', 'mono', e.hex));
      tr.appendChild(el('td', 'num', e.L.toFixed(3)));
      tr.appendChild(el('td', 'num', e.C.toFixed(3)));
      tr.appendChild(el('td', 'num', String(e.h)));
      var r = el('td', 'num');
      r.appendChild(document.createTextNode(ratioText(e.ratio)));
      tr.appendChild(r);
      ct.appendChild(tr);
    });
    var cbody = el('div', 'mwrap');
    cbody.appendChild(ct);
    if (v.errors.length) {
      var errs = el('div', 'sub');
      v.errors.forEach(function (m) { errs.appendChild(chipEl('warn', 'warn', m)); });
      cbody.appendChild(errs);
    }
    cards.appendChild(card('Colours', cbody));

    // Checks
    var chk = el('table', 'ptable checks');
    var h2 = el('tr');
    ['Status', 'Check', 'Result', 'What it means'].forEach(function (h) { var th = el('th', '', h); th.scope = 'col'; h2.appendChild(th); });
    chk.appendChild(h2);
    a.checks.forEach(function (c) {
      var tr = el('tr');
      var s = el('td'); s.appendChild(statusChip(c.status)); tr.appendChild(s);
      tr.appendChild(el('td', '', c.label));
      tr.appendChild(el('td', 'num', c.value));
      tr.appendChild(el('td', 'dim', c.detail));
      chk.appendChild(tr);
    });
    var kbody = el('div', 'mwrap');
    kbody.appendChild(chk);
    if (a.worst) {
      var w = el('p', 'sub');
      w.appendChild(chipEl('warn', 'warn', 'Worst: ' + a.worst));
      kbody.appendChild(w);
    }
    cards.appendChild(card('Checks', kbody));

    // Suggested fix
    if (v.fix) {
      var fb = el('div');
      var line = el('div', 'chiprow');
      line.appendChild(chipEl(v.fix.fixed ? 'ok' : 'warn', v.fix.fixed ? 'check' : 'warn', v.fix.fixed ? 'Fix found' : (v.fix.changed ? 'Partial fix' : 'No fix')));
      fb.appendChild(line);
      fb.appendChild(el('p', 'sub', v.fix.message));
      if (v.fix.changed) {
        var list = el('div', 'fixlist');
        v.fix.changes.forEach(function (c) {
          var item = el('div', 'fixitem');
          item.appendChild(el('span', 'num', '#' + (c.index + 1)));
          item.appendChild(swatchEl(c.from, 'sm'));
          item.appendChild(el('span', 'mono', c.from));
          item.appendChild(el('span', '', 'to'));
          item.appendChild(swatchEl(c.to, 'sm'));
          item.appendChild(el('span', 'mono', c.to));
          list.appendChild(item);
        });
        fb.appendChild(list);
        var apply = button('btn primary', 'Use suggested colours', 'wand');
        apply.addEventListener('click', function () { input.value = v.fix.text; request(true); input.focus(); });
        var row = el('div', 'actions');
        row.appendChild(apply);
        fb.appendChild(row);
      }
      cards.appendChild(card('Suggest fix', fb));
    }

    // Matrix
    var mb = el('div');
    var tabRow = el('div', 'tabrow');
    var drawMatrix = function () {
      mb.textContent = '';
      tabRow.textContent = '';
      tabRow.appendChild(tabs('Vision', [
        { id: 'normal', label: 'Normal' }, { id: 'protan', label: 'Protan' },
        { id: 'deutan', label: 'Deutan' }, { id: 'tritan', label: 'Tritan' }
      ], palTab.matrix, function (id) { palTab.matrix = id; drawMatrix(); }));
      mb.appendChild(tabRow);
      mb.appendChild(matrixTable(v, palTab.matrix));
      var cap = v.purpose === 'categorical'
        ? 'Delta E in OKLab x100. A mark (!) means under ' + (palTab.matrix === 'normal' ? v.thresholds.normal : v.thresholds.cvd) + (palTab.matrix === 'tritan' ? ' (tritan is reported, not judged)' : '') + '. Outlined cells are neighbours; the checks judge neighbours only.'
        : 'Delta E in OKLab x100. Darker cells are further apart.';
      mb.appendChild(el('p', 'sub', cap));
    };
    drawMatrix();
    cards.appendChild(card('Pairwise Delta E', mb));

    // Exports
    var eb = el('div');
    var drawExport = function () {
      eb.textContent = '';
      var bar = el('div', 'tabrow');
      bar.appendChild(tabs('Export format', [
        { id: 'css', label: 'CSS' }, { id: 'json', label: 'JSON' }, { id: 'ts', label: 'TypeScript' },
        { id: 'android', label: 'Android' }, { id: 'swift', label: 'Swift' }
      ], palTab.exp, function (id) { palTab.exp = id; drawExport(); }));
      var cp = button('btn', 'Copy', 'copy');
      cp.addEventListener('click', function () { copy(v.exports[palTab.exp]); });
      bar.appendChild(cp);
      eb.appendChild(bar);
      eb.appendChild(pre(v.exports[palTab.exp]));
    };
    drawExport();
    cards.appendChild(card('Export', eb));
    resultEl.appendChild(cards);
  }
  LAB_VIEWS.palette = showPalette;

  // ---- Design token pairs ----
  function showTokens(v) {
    clearResult();
    var r = v.report;
    var failing = r.pairs.filter(function (p) { return !p.verdicts.aaText; }).length;
    var s = el('div', 'summary');
    s.appendChild(failing ? chipEl('err', 'x', failing + ' of ' + r.pairs.length + ' pairs fail AA text') : chipEl('ok', 'check', 'All ' + r.pairs.length + ' pairs pass AA text'));
    s.appendChild(chipEl('info', 'info', r.mode === 'roles' ? 'text tokens on background tokens' : 'every pair (no text or background names found)'));
    resultEl.appendChild(s);
    var wrap = el('div', 'mwrap');
    var t = el('table', 'ptable tokens');
    var head = el('tr');
    ['Sample', 'Text token', 'Background token', 'Ratio', 'AA text', 'AAA text', 'UI parts'].forEach(function (h) { var th = el('th', '', h); th.scope = 'col'; head.appendChild(th); });
    t.appendChild(head);
    r.pairs.forEach(function (p) {
      var tr = el('tr');
      var c0 = el('td'); c0.appendChild(sample(p.fgHex, p.bgHex)); tr.appendChild(c0);
      var c1 = el('td'); c1.appendChild(el('div', 'mono', p.fg)); c1.appendChild(el('div', 'dim mono', p.fgHex)); tr.appendChild(c1);
      var c2 = el('td'); c2.appendChild(el('div', 'mono', p.bg)); c2.appendChild(el('div', 'dim mono', p.bgHex)); tr.appendChild(c2);
      tr.appendChild(el('td', 'num', ratioText(p.verdicts.ratio)));
      [p.verdicts.aaText, p.verdicts.aaaText, p.verdicts.ui].forEach(function (ok) {
        var td = el('td');
        td.appendChild(chipEl(ok ? 'ok' : 'err', ok ? 'check' : 'x', ok ? 'Pass' : 'Fail'));
        tr.appendChild(td);
      });
      t.appendChild(tr);
    });
    wrap.appendChild(t);
    resultEl.appendChild(wrap);
    if (r.errors.length || r.truncated) {
      var e = el('div', 'summary');
      r.errors.forEach(function (m) { e.appendChild(chipEl('warn', 'warn', m)); });
      if (r.truncated) e.appendChild(chipEl('info', 'info', 'Only the first 300 pairs are shown.'));
      resultEl.appendChild(e);
    }
  }
  LAB_VIEWS.tokens = showTokens;

  // ---- Table viewer ----
  var TYPE_LABEL = { number: 'number', text: 'text', boolean: 'bool', date: 'date', json: 'json', mixed: 'mixed', empty: 'empty' };
  function cmpCells(a, b) {
    if (a === null && b === null) return 0;
    if (a === null) return 1;
    if (b === null) return -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    var x = String(a), y = String(b);
    return x < y ? -1 : x > y ? 1 : 0;
  }
  function histogram(c) {
    var wrap = el('div', 'hist');
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', 'Distribution of ' + c.name + ' from ' + c.min + ' to ' + c.max);
    var bars = el('div', 'bars');
    var top = Math.max.apply(null, c.bins) || 1;
    c.bins.forEach(function (n) {
      var b = el('span', 'bar');
      b.style.height = Math.max(n ? 8 : 0, Math.round((n / top) * 100)) + '%';
      b.title = n + ' rows';
      bars.appendChild(b);
    });
    wrap.appendChild(bars);
    var ends = el('div', 'ends num');
    ends.appendChild(el('span', '', c.min));
    ends.appendChild(el('span', '', c.max));
    wrap.appendChild(ends);
    return wrap;
  }

  function showTable(v) {
    clearResult();
    var names = v.columns.map(function (c) { return c.name; });
    var st = { sort: -1, dir: 1, text: '', col: -1 };
    var widths = v.columns.map(function (c) { return c.type === 'number' || c.type === 'boolean' ? 110 : Math.min(260, Math.max(110, c.name.length * 9 + 56)); });
    var shown = [];

    var head = el('div', 'tbar');
    var count = el('span', 'chip info');
    var filter = el('input', 'tfilter');
    filter.type = 'search';
    filter.placeholder = 'Filter rows';
    filter.setAttribute('aria-label', 'Filter rows');
    var colSel = el('select', 'tcol');
    colSel.setAttribute('aria-label', 'Filter column');
    var all = el('option', '', 'All columns');
    all.value = '-1';
    colSel.appendChild(all);
    names.forEach(function (n, i) { var o = el('option', '', n); o.value = String(i); colSel.appendChild(o); });
    head.appendChild(count);
    head.appendChild(filter);
    head.appendChild(colSel);
    var spacer = el('span', 'grow');
    head.appendChild(spacer);
    var copyBtns = [['CSV', tableToCsv], ['JSON', tableToJson], ['Markdown', tableToMarkdown]];
    copyBtns.forEach(function (p) {
      var b = button('btn', 'Copy ' + p[0], 'copy');
      b.addEventListener('click', function () {
        copy(p[1](names, shown.map(function (i) { return v.rows[i]; })));
        setStatus('Copied ' + shown.length + ' rows as ' + p[0] + '.', 'okc');
      });
      head.appendChild(b);
    });
    resultEl.appendChild(head);
    if (v.truncated) {
      var tr = el('div', 'summary');
      tr.appendChild(chipEl('warn', 'warn', 'Showing the first ' + v.shown + ' of ' + v.total + ' rows. Sorting, filtering and copying use these rows.'));
      resultEl.appendChild(tr);
    }

    // Column statistics
    var det = el('details', 'tstats');
    det.appendChild(el('summary', '', 'Column statistics (' + v.columns.length + ' columns, ' + v.total + ' rows)'));
    var sw = el('div', 'mwrap');
    var stt = el('table', 'ptable');
    var sh = el('tr');
    ['Column', 'Type', 'Distinct', 'Nulls', 'Min', 'Max', 'Distribution'].forEach(function (h) { var th = el('th', '', h); th.scope = 'col'; sh.appendChild(th); });
    stt.appendChild(sh);
    v.columns.forEach(function (c) {
      var r = el('tr');
      r.appendChild(el('td', 'mono', c.name));
      var tt = el('td'); tt.appendChild(el('span', 'badge', TYPE_LABEL[c.type])); r.appendChild(tt);
      r.appendChild(el('td', 'num', String(c.distinct)));
      r.appendChild(el('td', 'num', String(c.nulls)));
      r.appendChild(el('td', 'num', c.min === undefined ? '' : c.min));
      r.appendChild(el('td', 'num', c.max === undefined ? '' : c.max));
      var d = el('td');
      if (c.bins) d.appendChild(histogram(c));
      r.appendChild(d);
      stt.appendChild(r);
    });
    sw.appendChild(stt);
    det.appendChild(sw);
    resultEl.appendChild(det);

    // The table
    var scroller = el('div', 'tscroll');
    scroller.tabIndex = 0;
    scroller.setAttribute('role', 'region');
    scroller.setAttribute('aria-label', 'Table of rows');
    var table = el('table', 'dtable');
    var colgroup = el('colgroup');
    var numCol = el('col'); numCol.style.width = '52px'; colgroup.appendChild(numCol);
    var cols = v.columns.map(function (c, i) { var k = el('col'); k.style.width = widths[i] + 'px'; colgroup.appendChild(k); return k; });
    table.appendChild(colgroup);
    var thead = el('thead');
    var hr = el('tr');
    var corner = el('th', 'rn', '#'); corner.scope = 'col'; hr.appendChild(corner);
    var ths = v.columns.map(function (c, i) {
      var th = el('th');
      th.scope = 'col';
      th.setAttribute('aria-sort', 'none');
      var b = button('hbtn');
      b.appendChild(el('span', 'hname', c.name));
      b.appendChild(el('span', 'badge', TYPE_LABEL[c.type]));
      var arrow = el('span', 'arrow');
      b.appendChild(arrow);
      b.addEventListener('click', function () {
        if (st.sort === i) st.dir = -st.dir; else { st.sort = i; st.dir = 1; }
        draw();
      });
      th.appendChild(b);
      var rs = el('span', 'rs');
      rs.tabIndex = 0;
      rs.setAttribute('role', 'separator');
      rs.setAttribute('aria-orientation', 'vertical');
      rs.setAttribute('aria-label', 'Resize column ' + c.name + ' (left and right arrow keys)');
      var setW = function (w) { widths[i] = Math.max(60, Math.min(900, w)); cols[i].style.width = widths[i] + 'px'; };
      rs.addEventListener('pointerdown', function (e) {
        e.preventDefault();
        var x0 = e.clientX, w0 = widths[i];
        var move = function (ev) { setW(w0 + ev.clientX - x0); };
        var up = function () { document.removeEventListener('pointermove', move); document.removeEventListener('pointerup', up); };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      });
      rs.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); setW(widths[i] - 12); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); setW(widths[i] + 12); }
      });
      th.appendChild(rs);
      hr.appendChild(th);
      return { th: th, arrow: arrow };
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = el('tbody');
    table.appendChild(tbody);
    scroller.appendChild(table);
    resultEl.appendChild(scroller);

    function draw() {
      var q = st.text.toLowerCase();
      var idx = [];
      for (var r = 0; r < v.rows.length; r++) {
        if (q) {
          var row = v.rows[r], hit = false;
          for (var c = 0; c < row.length && !hit; c++) {
            if (st.col >= 0 && st.col !== c) continue;
            if (row[c] !== null && String(row[c]).toLowerCase().indexOf(q) >= 0) hit = true;
          }
          if (!hit) continue;
        }
        idx.push(r);
      }
      if (st.sort >= 0) {
        idx.sort(function (a, b) {
          var x = v.rows[a][st.sort], y = v.rows[b][st.sort];
          if (x === null || y === null) return cmpCells(x, y);
          return cmpCells(x, y) * st.dir || a - b;
        });
      }
      shown = idx;
      ths.forEach(function (h, i) {
        var on = st.sort === i;
        h.th.setAttribute('aria-sort', on ? (st.dir > 0 ? 'ascending' : 'descending') : 'none');
        h.arrow.textContent = '';
        if (on) h.arrow.appendChild(icon(st.dir > 0 ? 'up' : 'down'));
      });
      count.textContent = idx.length === v.rows.length ? v.total + ' rows' : idx.length + ' of ' + v.rows.length + ' rows';
      tbody.textContent = '';
      var frag = document.createDocumentFragment();
      idx.forEach(function (ri) {
        var tr2 = el('tr');
        tr2.appendChild(el('td', 'rn num', String(ri + 1)));
        v.rows[ri].forEach(function (cell, ci) {
          var td = el('td');
          if (cell === null) { td.className = 'z'; td.textContent = 'null'; }
          else {
            td.textContent = String(cell);
            td.title = String(cell);
            if (typeof cell === 'number') td.className = 'num r';
          }
          tr2.appendChild(td);
        });
        frag.appendChild(tr2);
      });
      tbody.appendChild(frag);
      if (!idx.length) {
        var none = el('tr');
        var nt = el('td', 'z', 'No rows match the filter.');
        nt.colSpan = v.columns.length + 1;
        none.appendChild(nt);
        tbody.appendChild(none);
      }
    }
    var typed = null;
    filter.addEventListener('input', function () { clearTimeout(typed); typed = setTimeout(function () { st.text = filter.value; draw(); }, 120); });
    colSel.addEventListener('change', function () { st.col = Number(colSel.value); draw(); });
    draw();
  }
  LAB_VIEWS.table = showTable;
  `;
}
