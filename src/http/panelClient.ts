// The script that runs inside the API Client webview. It is a string so the panel needs no bundler.
// Rules for editing it: no backticks and no dollar-brace sequences inside the string, and every piece of
// data from the network or from files goes into the page with textContent, never innerHTML.
// The JSON tree mirrors the Toolbox tree (src/workbench/client.ts) and uses the same styles.

import { jsonForScript } from "../workbench/client";

export interface PanelData {
  methods: string[];
  targets: { id: string; label: string }[];
  maxBytes: number;
  timeoutMs?: number;
}

export function buildPanelScript(data: PanelData): string {
  return String.raw`(function () {
  'use strict';
  var vscode = acquireVsCodeApi();
  var DATA = ${jsonForScript(data)};
  var ICONS = {
    check: 'M3 8.5l3.2 3L13 4.5',
    x: 'M4 4l8 8M12 4l-8 8',
    warn: 'M8 2l6.5 11.5h-13zM8 6.5v3M8 11.5v.1',
    info: 'M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 7.5v3.5M8 5v.1',
    redirect: 'M3 8h9M8.5 4.5L12 8l-3.5 3.5',
    chev: 'M6 3.5l4.5 4.5L6 12.5',
    send: 'M2 8l12-5-4 11-2.5-4.5z',
    stop: 'M4 4h8v8H4z',
    plus: 'M8 3v10M3 8h10',
    trash: 'M3 4.5h10M6 4.5V3h4v1.5M5 4.5l.5 8.5h5l.5-8.5',
    folder: 'M2 4.5h4l1.5 1.5H14v6.5H2z',
    lock: 'M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2'
  };
  var FAMILY = {
    '1xx': { label: 'Informational', icon: 'info', cls: 'info' },
    '2xx': { label: 'Success', icon: 'check', cls: 'ok' },
    '3xx': { label: 'Redirect', icon: 'redirect', cls: 'info' },
    '4xx': { label: 'Client error', icon: 'warn', cls: 'warn' },
    '5xx': { label: 'Server error', icon: 'x', cls: 'err' },
    other: { label: 'Unknown', icon: 'info', cls: 'info' }
  };

  var state = {
    req: null, envs: [], activeEnv: '', items: [], history: [], secretFlags: {},
    reqTab: 'params', resTab: 'body', rail: 'collections', bodyMode: 'pretty',
    response: null, sending: false, sendId: 0, previewTimer: null, openFolders: {}
  };
  var $ = function (id) { return document.getElementById(id); };

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }
  function icon(name) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'i');
    s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICONS[name]);
    s.appendChild(p);
    return s;
  }
  function button(cls, label, iconName, title) {
    var b = el('button', cls);
    b.type = 'button';
    if (iconName) b.appendChild(icon(iconName));
    if (label) b.appendChild(document.createTextNode(label));
    if (title) { b.title = title; if (!label) b.setAttribute('aria-label', title); }
    return b;
  }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function fmtMs(n) {
    if (n === undefined || n === null) return '-';
    return n < 10 ? n.toFixed(1) + ' ms' : n < 1000 ? Math.round(n) + ' ms' : (n / 1000).toFixed(2) + ' s';
  }
  function post(msg) { vscode.postMessage(msg); }
  function status(message, isError) {
    var m = $('msg');
    m.textContent = '';
    if (message) { m.appendChild(icon(isError ? 'x' : 'check')); m.appendChild(document.createTextNode(message)); }
    m.className = 'msg' + (isError ? ' err' : '');
  }

  // ---- Request model helpers ----
  function blank() {
    return { method: 'GET', url: '', query: [], headers: [], body: { kind: 'none' }, auth: { kind: 'none' },
      options: { timeoutMs: DATA.timeoutMs || 30000, followRedirects: true, insecureTls: false } };
  }
  function schedulePreview() {
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(function () {
      post({ type: 'preview', request: state.req, env: state.activeEnv });
    }, 200);
  }
  function changed() { schedulePreview(); }

  // ---- Key/value tables ----
  function kvTable(list, opts) {
    var wrap = el('div', 'kvt');
    function draw() {
      wrap.textContent = '';
      list.forEach(function (row, i) {
        var line = el('div', 'kvrow');
        var on = el('input');
        on.type = 'checkbox';
        on.checked = row.enabled !== false;
        on.setAttribute('aria-label', 'Enabled');
        on.addEventListener('change', function () { row.enabled = on.checked; changed(); });
        var k = el('input', 'txt');
        k.value = row.key;
        k.placeholder = opts.keyHint || 'Name';
        k.setAttribute('aria-label', 'Name');
        k.addEventListener('input', function () { row.key = k.value; changed(); });
        line.appendChild(on);
        line.appendChild(k);
        var v;
        if (opts.fileToggle) {
          var kind = button('btn', row.file ? 'File' : 'Text');
          kind.setAttribute('aria-pressed', String(!!row.file));
          kind.title = 'Switch between a text value and a file';
          kind.addEventListener('click', function () { row.file = !row.file; row.value = ''; draw(); changed(); });
          line.appendChild(kind);
        }
        v = el('input', 'txt');
        v.value = row.value;
        v.placeholder = row.file ? 'File path' : (opts.valueHint || 'Value');
        v.setAttribute('aria-label', 'Value');
        v.addEventListener('input', function () { row.value = v.value; changed(); });
        line.appendChild(v);
        if (opts.fileToggle && row.file) {
          var br = button('btn', 'Browse');
          br.addEventListener('click', function () { post({ type: 'pickFile', target: 'multipart:' + i }); });
          line.appendChild(br);
        }
        var del = button('btn icon', '', 'trash', 'Remove row');
        del.addEventListener('click', function () { list.splice(i, 1); draw(); changed(); });
        line.appendChild(del);
        wrap.appendChild(line);
      });
      var add = button('btn', 'Add', 'plus');
      add.addEventListener('click', function () {
        list.push(opts.fileToggle ? { key: '', value: '', enabled: true, file: false } : { key: '', value: '', enabled: true });
        draw();
        var inputs = wrap.querySelectorAll('input.txt');
        if (inputs.length >= 2) inputs[inputs.length - 2].focus();
      });
      wrap.appendChild(add);
    }
    draw();
    return wrap;
  }

  function field(label, input, hint) {
    var f = el('label', 'fld');
    f.appendChild(el('span', 'lbl', label));
    f.appendChild(input);
    if (hint) f.appendChild(el('span', 'hint', hint));
    return f;
  }
  function textInput(value, onInput, placeholder, type) {
    var i = el('input', 'txt');
    if (type) i.type = type;
    i.value = value;
    if (placeholder) i.placeholder = placeholder;
    i.addEventListener('input', function () { onInput(i.value); });
    return i;
  }
  function select(options, value, onChange) {
    var s = el('select', 'sel');
    options.forEach(function (o) {
      var op = el('option', '', o.label);
      op.value = o.value;
      s.appendChild(op);
    });
    s.value = value;
    s.addEventListener('change', function () { onChange(s.value); });
    return s;
  }

  // ---- Request tabs ----
  var REQ_TABS = [['params', 'Params'], ['headers', 'Headers'], ['body', 'Body'], ['auth', 'Auth'], ['options', 'Settings']];
  function counts(tab) {
    var r = state.req;
    if (tab === 'params') return r.query.filter(function (x) { return x.enabled && x.key; }).length;
    if (tab === 'headers') return r.headers.filter(function (x) { return x.enabled && x.key; }).length;
    if (tab === 'body') return r.body.kind === 'none' ? 0 : 1;
    if (tab === 'auth') return r.auth.kind === 'none' ? 0 : 1;
    return 0;
  }
  function drawReqTabs() {
    var bar = $('req-tabs');
    bar.textContent = '';
    REQ_TABS.forEach(function (t) {
      var b = button('tab', t[1]);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(state.reqTab === t[0]));
      var n = counts(t[0]);
      if (n) b.appendChild(el('span', 'count num', String(n)));
      b.addEventListener('click', function () { state.reqTab = t[0]; drawReqTabs(); drawReqPanel(); });
      bar.appendChild(b);
    });
  }
  function drawReqPanel() {
    var box = $('req-panel');
    box.textContent = '';
    var r = state.req;
    if (state.reqTab === 'params') {
      box.appendChild(el('p', 'note', 'Parameters are added to the URL when you send. Values are percent-encoded.'));
      box.appendChild(kvTable(r.query, { keyHint: 'Parameter' }));
    } else if (state.reqTab === 'headers') {
      box.appendChild(kvTable(r.headers, { keyHint: 'Header' }));
    } else if (state.reqTab === 'body') {
      drawBody(box);
    } else if (state.reqTab === 'auth') {
      drawAuth(box);
    } else {
      drawOptions(box);
    }
  }
  function drawBody(box) {
    var r = state.req;
    var kinds = [['none', 'None'], ['raw', 'Raw text'], ['json', 'JSON'], ['form', 'Form (urlencoded)'], ['multipart', 'Multipart form'], ['file', 'File']];
    box.appendChild(field('Body type', select(kinds.map(function (k) { return { value: k[0], label: k[1] }; }), r.body.kind, function (v) {
      var old = r.body;
      if (v === 'none') r.body = { kind: 'none' };
      else if (v === 'raw') r.body = { kind: 'raw', text: old.text || '', contentType: '' };
      else if (v === 'json') r.body = { kind: 'json', text: old.text || '' };
      else if (v === 'form') r.body = { kind: 'form', fields: [] };
      else if (v === 'multipart') r.body = { kind: 'multipart', fields: [] };
      else r.body = { kind: 'file', path: '' };
      drawReqTabs(); drawReqPanel(); changed();
    })));
    var b = r.body;
    if (b.kind === 'none') {
      box.appendChild(el('p', 'note', 'This request has no body.'));
    } else if (b.kind === 'raw' || b.kind === 'json') {
      if (b.kind === 'raw') box.appendChild(field('Content-Type (optional)', textInput(b.contentType || '', function (v) { b.contentType = v; changed(); }, 'text/plain')));
      var ta = el('textarea', 'bodyta');
      ta.value = b.text;
      ta.spellcheck = false;
      ta.setAttribute('aria-label', 'Request body');
      var check = el('div', 'jsonstate');
      var validate = function () {
        check.textContent = '';
        if (b.kind !== 'json' || b.text.trim() === '') return;
        if (/[{][{]/.test(b.text)) { check.appendChild(icon('info')); check.appendChild(document.createTextNode('Contains variables: JSON is checked after they are resolved.')); return; }
        try { JSON.parse(b.text); check.className = 'jsonstate okc'; check.appendChild(icon('check')); check.appendChild(document.createTextNode('Valid JSON')); }
        catch (e) { check.className = 'jsonstate err'; check.appendChild(icon('x')); check.appendChild(document.createTextNode('Invalid JSON: ' + e.message)); }
      };
      ta.addEventListener('input', function () { b.text = ta.value; validate(); changed(); });
      box.appendChild(ta);
      if (b.kind === 'json') {
        var fmt = button('btn', 'Format JSON');
        fmt.addEventListener('click', function () {
          try { b.text = JSON.stringify(JSON.parse(b.text), null, 2); ta.value = b.text; validate(); changed(); }
          catch (e) { validate(); }
        });
        var row = el('div', 'rowline');
        row.appendChild(fmt);
        row.appendChild(check);
        box.appendChild(row);
        validate();
      }
    } else if (b.kind === 'form') {
      box.appendChild(kvTable(b.fields, { keyHint: 'Field' }));
    } else if (b.kind === 'multipart') {
      box.appendChild(kvTable(b.fields, { keyHint: 'Field', fileToggle: true }));
    } else if (b.kind === 'file') {
      var pathRow = el('div', 'rowline');
      pathRow.appendChild(textInput(b.path, function (v) { b.path = v; changed(); }, 'Path to the file to send as the body'));
      var browse = button('btn', 'Browse');
      browse.addEventListener('click', function () { post({ type: 'pickFile', target: 'body' }); });
      pathRow.appendChild(browse);
      box.appendChild(pathRow);
    }
  }
  function drawAuth(box) {
    var r = state.req;
    var kinds = [['none', 'No auth'], ['bearer', 'Bearer token'], ['basic', 'Basic'], ['apikey', 'API key']];
    box.appendChild(field('Type', select(kinds.map(function (k) { return { value: k[0], label: k[1] }; }), r.auth.kind, function (v) {
      if (v === 'none') r.auth = { kind: 'none' };
      else if (v === 'bearer') r.auth = { kind: 'bearer', token: '' };
      else if (v === 'basic') r.auth = { kind: 'basic', username: '', password: '' };
      else r.auth = { kind: 'apikey', name: 'X-API-Key', value: '', in: 'header' };
      drawReqTabs(); drawReqPanel(); changed();
    })));
    var a = r.auth;
    var hint = 'Use a secret variable such as {{token}}. Literal credentials are never saved to collections or history.';
    if (a.kind === 'bearer') box.appendChild(field('Token', textInput(a.token, function (v) { a.token = v; changed(); }, '{{token}}'), hint));
    if (a.kind === 'basic') {
      box.appendChild(field('Username', textInput(a.username, function (v) { a.username = v; changed(); }, '{{user}}')));
      box.appendChild(field('Password', textInput(a.password, function (v) { a.password = v; changed(); }, '{{password}}'), hint));
    }
    if (a.kind === 'apikey') {
      box.appendChild(field('Name', textInput(a.name, function (v) { a.name = v; changed(); }, 'X-API-Key')));
      box.appendChild(field('Value', textInput(a.value, function (v) { a.value = v; changed(); }, '{{apiKey}}'), hint));
      box.appendChild(field('Send in', select([{ value: 'header', label: 'Header' }, { value: 'query', label: 'Query string' }], a.in, function (v) { a.in = v; changed(); })));
    }
    if (a.kind === 'none') box.appendChild(el('p', 'note', 'No credentials are added.'));
  }
  function drawOptions(box) {
    var o = state.req.options;
    box.appendChild(field('Timeout (seconds)', textInput(String(Math.round(o.timeoutMs / 1000)), function (v) {
      var n = Number(v);
      if (isFinite(n) && n >= 1 && n <= 600) o.timeoutMs = Math.round(n * 1000);
    }, '30', 'number')));
    var follow = el('label', 'chk');
    var fc = el('input'); fc.type = 'checkbox'; fc.checked = o.followRedirects;
    fc.addEventListener('change', function () { o.followRedirects = fc.checked; });
    follow.appendChild(fc); follow.appendChild(document.createTextNode('Follow redirects (up to 10)'));
    box.appendChild(follow);
    var tls = el('label', 'chk');
    var tc = el('input'); tc.type = 'checkbox'; tc.checked = !o.insecureTls;
    var warn = el('div', 'banner warn');
    var drawWarn = function () {
      warn.textContent = '';
      warn.hidden = !o.insecureTls;
      if (o.insecureTls) {
        warn.appendChild(icon('warn'));
        warn.appendChild(document.createTextNode('TLS certificate verification is OFF for this request. Anyone on the network path could impersonate the server. Use only for servers you trust, such as a local dev server.'));
      }
    };
    tc.addEventListener('change', function () { o.insecureTls = !tc.checked; drawWarn(); drawBanner(); });
    tls.appendChild(tc); tls.appendChild(document.createTextNode('Verify TLS certificates (recommended)'));
    box.appendChild(tls);
    box.appendChild(warn);
    drawWarn();
    box.appendChild(el('p', 'note', 'Responses larger than ' + fmtBytes(DATA.maxBytes) + ' are cut off and marked as truncated.'));
  }
  function drawBanner() {
    var b = $('banner');
    b.textContent = '';
    b.hidden = !state.req.options.insecureTls;
    if (state.req.options.insecureTls) {
      b.appendChild(icon('warn'));
      b.appendChild(document.createTextNode('TLS verification is off for this request.'));
    }
  }

  // ---- URL bar ----
  function drawUrlBar() {
    var m = $('method');
    m.textContent = '';
    DATA.methods.forEach(function (x) { var o = el('option', '', x); o.value = x; m.appendChild(o); });
    if (DATA.methods.indexOf(state.req.method) < 0) { var o = el('option', '', state.req.method); o.value = state.req.method; m.appendChild(o); }
    m.value = state.req.method;
    $('url').value = state.req.url;
    $('name').value = state.req.name || '';
    drawBanner();
  }
  function drawSendState() {
    var send = $('send'), cancel = $('cancel');
    send.disabled = state.sending;
    cancel.hidden = !state.sending;
    $('spin').hidden = !state.sending;
  }

  // ---- Environments ----
  function drawEnvSelect() {
    var s = $('env');
    s.textContent = '';
    var none = el('option', '', 'No environment'); none.value = ''; s.appendChild(none);
    state.envs.forEach(function (e) { var o = el('option', '', e.name); o.value = e.name; s.appendChild(o); });
    s.value = state.activeEnv || '';
  }
  var editing = null;
  function openEnvEditor() {
    editing = JSON.parse(JSON.stringify(state.envs));
    editing.forEach(function (e) { e.variables.forEach(function (v) { v.typed = ''; }); });
    drawEnvEditor(Math.max(0, state.envs.map(function (e) { return e.name; }).indexOf(state.activeEnv)));
    $('env-dialog').hidden = false;
    $('env-name').focus();
  }
  var envIndex = 0;
  function drawEnvEditor(index) {
    envIndex = index;
    var tabs = $('env-tabs');
    tabs.textContent = '';
    editing.forEach(function (e, i) {
      var b = button('tab', e.name || 'Untitled');
      b.setAttribute('aria-selected', String(i === envIndex));
      b.addEventListener('click', function () { drawEnvEditor(i); });
      tabs.appendChild(b);
    });
    var add = button('btn', 'New environment', 'plus');
    add.addEventListener('click', function () { editing.push({ name: 'env' + (editing.length + 1), variables: [] }); drawEnvEditor(editing.length - 1); });
    tabs.appendChild(add);
    var body = $('env-body');
    body.textContent = '';
    var e = editing[envIndex];
    $('env-name').hidden = !e;
    $('env-remove').hidden = !e;
    if (!e) { body.appendChild(el('p', 'note', 'Create an environment, such as dev or staging, to hold variables like {{baseUrl}} and {{token}}.')); return; }
    $('env-name').value = e.name;
    e.variables.forEach(function (v, i) {
      var line = el('div', 'kvrow env');
      var k = el('input', 'txt'); k.value = v.key; k.placeholder = 'Variable name'; k.setAttribute('aria-label', 'Variable name');
      k.addEventListener('input', function () { v.key = k.value; });
      var val = el('input', 'txt');
      val.setAttribute('aria-label', 'Value');
      var secretStored = v.secret && state.secretFlags[e.name + '\u0000' + v.key];
      var syncVal = function () {
        val.type = v.secret ? 'password' : 'text';
        val.value = v.secret ? v.typed : v.value;
        val.placeholder = v.secret ? (secretStored && !v.typed ? 'Stored in secret storage (type to replace)' : 'Secret value') : 'Value';
      };
      val.addEventListener('input', function () { if (v.secret) v.typed = val.value; else v.value = val.value; });
      var sec = el('label', 'chk');
      var sc = el('input'); sc.type = 'checkbox'; sc.checked = !!v.secret;
      sc.addEventListener('change', function () { v.secret = sc.checked; if (v.secret) { v.value = ''; } syncVal(); });
      sec.appendChild(sc);
      sec.appendChild(icon('lock'));
      sec.appendChild(document.createTextNode('Secret'));
      syncVal();
      var del = button('btn icon', '', 'trash', 'Remove variable');
      del.addEventListener('click', function () { e.variables.splice(i, 1); drawEnvEditor(envIndex); });
      line.appendChild(k); line.appendChild(val); line.appendChild(sec); line.appendChild(del);
      body.appendChild(line);
    });
    var addVar = button('btn', 'Add variable', 'plus');
    addVar.addEventListener('click', function () { e.variables.push({ key: '', value: '', secret: false, typed: '' }); drawEnvEditor(envIndex); });
    body.appendChild(addVar);
  }
  function saveEnvEditor() {
    var secrets = [];
    editing.forEach(function (e) {
      e.variables.forEach(function (v) { if (v.secret && v.typed) secrets.push({ env: e.name, key: v.key, value: v.typed }); });
    });
    var clean = editing.map(function (e) {
      return { name: e.name, variables: e.variables.filter(function (v) { return v.key; }).map(function (v) { return { key: v.key, value: v.secret ? '' : v.value, secret: !!v.secret }; }) };
    });
    post({ type: 'saveEnvs', environments: clean, secrets: secrets, active: state.activeEnv });
    $('env-dialog').hidden = true;
  }

  // ---- Rail: collections and history ----
  function drawRailTabs() {
    ['collections', 'history'].forEach(function (id) { $('rail-' + id).setAttribute('aria-selected', String(state.rail === id)); });
  }
  function methodTag(m) { var t = el('span', 'mtag ' + m.toLowerCase(), m.length > 6 ? m.slice(0, 5) : m); return t; }
  function drawRail() {
    drawRailTabs();
    var box = $('rail-list');
    box.textContent = '';
    if (state.rail === 'collections') {
      var head = el('div', 'railbar');
      var nf = button('btn', 'Folder', 'folder'); nf.addEventListener('click', function () { post({ type: 'newFolder' }); });
      var imp = button('btn', 'Import'); imp.addEventListener('click', function () { post({ type: 'importCollection' }); });
      var exp = button('btn', 'Export'); exp.addEventListener('click', function () { post({ type: 'exportCollection' }); });
      head.appendChild(nf); head.appendChild(imp); head.appendChild(exp);
      box.appendChild(head);
      if (!state.items.length) box.appendChild(el('p', 'note', 'Nothing saved yet. Press Save to add this request.'));
      drawItems(box, state.items, 0);
    } else {
      var hh = el('div', 'railbar');
      var clr = button('btn', 'Clear history', 'trash'); clr.addEventListener('click', function () { post({ type: 'clearHistory' }); });
      hh.appendChild(clr);
      box.appendChild(hh);
      if (!state.history.length) box.appendChild(el('p', 'note', 'Sent requests appear here. Credentials and response bodies are never stored.'));
      state.history.forEach(function (h) {
        var b = button('item hist');
        b.appendChild(methodTag(h.method));
        var col = el('span', 'hname');
        col.appendChild(el('span', 'u', h.url));
        var meta = el('span', 'hmeta num');
        if (h.error) meta.textContent = 'Failed: ' + h.error;
        else meta.textContent = (h.status || '') + ' ' + (h.statusText || '') + ' - ' + fmtMs(h.ms) + (h.bytes !== undefined ? ' - ' + fmtBytes(h.bytes) : '');
        col.appendChild(meta);
        b.appendChild(col);
        b.addEventListener('click', function () { post({ type: 'openHistory', id: h.id }); });
        box.appendChild(b);
      });
    }
  }
  function drawItems(box, items, depth) {
    items.forEach(function (it) {
      var row = el('div', 'crow');
      row.style.setProperty('--d', depth);
      if (it.type === 'folder') {
        var open = state.openFolders[it.id] !== false;
        var fb = button('item', it.name, 'chev');
        fb.setAttribute('aria-expanded', String(open));
        fb.classList.add('folder');
        fb.addEventListener('click', function () { state.openFolders[it.id] = !open; drawRail(); });
        row.appendChild(fb);
        var del = button('btn icon sm', '', 'trash', 'Delete folder ' + it.name);
        del.addEventListener('click', function () { post({ type: 'deleteItem', id: it.id }); });
        row.appendChild(del);
        box.appendChild(row);
        if (open) drawItems(box, it.items, depth + 1);
      } else {
        var rb = button('item');
        rb.appendChild(methodTag(it.request.method));
        rb.appendChild(el('span', 'name', it.name));
        rb.addEventListener('click', function () { post({ type: 'openItem', id: it.id }); });
        row.appendChild(rb);
        var d2 = button('btn icon sm', '', 'trash', 'Delete ' + it.name);
        d2.addEventListener('click', function () { post({ type: 'deleteItem', id: it.id }); });
        row.appendChild(d2);
        box.appendChild(row);
      }
    });
  }

  // ---- Response ----
  var CHUNK = 100;
  function leaf(v) {
    if (v === null) return el('span', 'z', 'null');
    if (typeof v === 'string') return el('span', 's', JSON.stringify(v));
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
    } else row.appendChild(el('span', 'tg'));
    if (key !== null) {
      row.appendChild(el('span', 'k', typeof key === 'number' ? String(key) : JSON.stringify(key)));
      row.appendChild(el('span', 'p', ':'));
    }
    if (branch) row.appendChild(el('span', 'sum', Array.isArray(v) ? '[' + v.length + ']' : '{' + Object.keys(v).length + '}'));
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
          var shown = 0, more = null;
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
      btn.addEventListener('click', function () { setOpen(kids.hidden, 0); });
      wrap.setOpen = setOpen;
      if (open) setOpen(true, open - 1 > 0 ? open - 1 : 0);
    }
    return wrap;
  }
  function pre(text) { var p = el('pre', 'plain'); p.textContent = text; return p; }

  function drawResponse() {
    var box = $('res');
    var r = state.response;
    var chipbox = $('res-chips');
    chipbox.textContent = '';
    $('res-actions').textContent = '';
    box.textContent = '';
    if (!r) {
      $('res-tabs').textContent = '';
      var empty = el('div', 'empty');
      empty.appendChild(el('p', '', 'No response yet.'));
      empty.appendChild(el('p', 'note', 'Press Send (Ctrl+Enter). Nothing is sent until you do.'));
      box.appendChild(empty);
      return;
    }
    var fam = FAMILY[r.family] || FAMILY.other;
    var chip = el('span', 'chip ' + fam.cls);
    chip.setAttribute('role', 'status');
    chip.appendChild(icon(fam.icon));
    chip.appendChild(document.createTextNode(r.status + ' ' + (r.statusText || '') + ' - ' + fam.label));
    chipbox.appendChild(chip);
    chipbox.appendChild(el('span', 'stat num', fmtMs(r.timings.total)));
    var sz = el('span', 'stat num', fmtBytes(r.size));
    chipbox.appendChild(sz);
    if (r.truncated) {
      var tr = el('span', 'chip warn');
      tr.appendChild(icon('warn'));
      tr.appendChild(document.createTextNode('Truncated at ' + fmtBytes(DATA.maxBytes) + (r.declaredLength ? ' of ' + fmtBytes(r.declaredLength) : '')));
      chipbox.appendChild(tr);
    }
    if (r.redirects.length) chipbox.appendChild(el('span', 'stat', r.redirects.length + ' redirect' + (r.redirects.length > 1 ? 's' : '')));

    var tabs = $('res-tabs');
    tabs.textContent = '';
    [['body', 'Body'], ['headers', 'Headers'], ['cookies', 'Cookies'], ['timing', 'Timing']].forEach(function (t) {
      var b = button('tab', t[1]);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(state.resTab === t[0]));
      var n = t[0] === 'headers' ? r.headers.length : t[0] === 'cookies' ? r.cookies.length : 0;
      if (n) b.appendChild(el('span', 'count num', String(n)));
      b.addEventListener('click', function () { state.resTab = t[0]; drawResponse(); });
      tabs.appendChild(b);
    });

    var acts = $('res-actions');
    if (state.resTab === 'body') {
      var bd = r.body;
      if (bd.kind === 'json' || (bd.kind === 'text' && bd.pretty)) {
        var seg = el('div', 'seg');
        seg.setAttribute('role', 'group');
        seg.setAttribute('aria-label', 'Body view');
        var modes = bd.kind === 'json' ? [['pretty', 'Tree'], ['formatted', 'Formatted'], ['raw', 'Raw']] : [['pretty', 'Pretty'], ['raw', 'Raw']];
        if (modes.every(function (m) { return m[0] !== state.bodyMode; })) state.bodyMode = 'pretty';
        modes.forEach(function (m) {
          var b = button('', m[1]);
          b.setAttribute('aria-pressed', String(state.bodyMode === m[0]));
          b.addEventListener('click', function () { state.bodyMode = m[0]; drawResponse(); });
          seg.appendChild(b);
        });
        acts.appendChild(seg);
      }
      var copy = button('btn', 'Copy');
      copy.addEventListener('click', function () { post({ type: 'copyBody' }); });
      var save = button('btn', 'Save response');
      save.addEventListener('click', function () { post({ type: 'saveResponse' }); });
      acts.appendChild(copy);
      acts.appendChild(save);
      if (bd.kind === 'json') {
        var tb = button('btn', 'Open in Toolbox');
        tb.title = 'Open this body in the Toolbox JSON view';
        tb.addEventListener('click', function () { post({ type: 'openToolbox' }); });
        acts.appendChild(tb);
      }
    }
    if (state.resTab === 'body') drawBody2(box, r.body);
    else if (state.resTab === 'headers') drawHeaders(box, r);
    else if (state.resTab === 'cookies') drawCookies(box, r);
    else drawTiming(box, r);
  }
  function drawBody2(box, bd) {
    if (bd.kind === 'empty') { box.appendChild(el('div', 'empty', 'The response has no body.')); return; }
    if (bd.kind === 'image') {
      var wrap = el('div', 'imgwrap');
      var img = document.createElement('img');
      img.src = bd.dataUri;
      img.alt = 'Response image (' + bd.mime + ')';
      wrap.appendChild(img);
      box.appendChild(wrap);
      return;
    }
    if (bd.kind === 'binary') {
      box.appendChild(el('div', 'empty', 'Binary content. Use Save response to keep it. First bytes:'));
      box.appendChild(pre(bd.hex));
      return;
    }
    if (bd.kind === 'json') {
      if (state.bodyMode === 'raw') { box.appendChild(pre(bd.text)); return; }
      if (state.bodyMode === 'formatted') { box.appendChild(pre(bd.pretty)); return; }
      var tree = el('div', 'tree');
      tree.setAttribute('role', 'tree');
      tree.appendChild(treeNode(null, bd.value, 0, 3));
      box.appendChild(tree);
      return;
    }
    box.appendChild(pre(state.bodyMode === 'raw' || !bd.pretty ? bd.text : bd.pretty));
  }
  function table(head, rows) {
    var t = el('table', 'tbl');
    var th = el('tr');
    head.forEach(function (h) { th.appendChild(el('th', '', h)); });
    t.appendChild(th);
    rows.forEach(function (r) {
      var tr = el('tr');
      r.forEach(function (c) { tr.appendChild(el('td', 'mono', c)); });
      t.appendChild(tr);
    });
    return t;
  }
  function drawHeaders(box, r) {
    var info = el('div', 'kvinfo');
    info.appendChild(el('div', '', 'Final URL: ' + r.finalUrl));
    info.appendChild(el('div', '', 'HTTP/' + r.httpVersion));
    r.redirects.forEach(function (h) { info.appendChild(el('div', '', 'Redirect ' + h.status + ': ' + h.url + ' to ' + h.location)); });
    box.appendChild(info);
    box.appendChild(table(['Name', 'Value'], r.headers));
  }
  function drawCookies(box, r) {
    if (!r.cookies.length) { box.appendChild(el('div', 'empty', 'The response set no cookies.')); return; }
    box.appendChild(table(['Name', 'Value', 'Domain', 'Path', 'Expires', 'Secure', 'HttpOnly', 'SameSite'], r.cookies.map(function (c) {
      return [c.name, c.value, c.domain || '', c.path || '', c.expires || c.maxAge || '', c.secure ? 'Yes' : 'No', c.httpOnly ? 'Yes' : 'No', c.sameSite || ''];
    })));
  }
  function drawTiming(box, r) {
    var t = r.timings;
    var parts = [['DNS lookup', t.dns], ['TCP connect', t.connect], ['TLS handshake', t.tls], ['Waiting (TTFB)', t.ttfb], ['Download', t.download]];
    var known = parts.filter(function (p) { return p[1] !== undefined && p[1] !== null; });
    var sum = known.reduce(function (a, p) { return a + p[1]; }, 0) || 1;
    var bar = el('div', 'tbar');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', 'Timing breakdown: ' + known.map(function (p) { return p[0] + ' ' + fmtMs(p[1]); }).join(', '));
    known.forEach(function (p, i) {
      var seg = el('span', 'tseg s' + i);
      seg.style.flexGrow = String(Math.max(p[1], sum * 0.01));
      bar.appendChild(seg);
    });
    box.appendChild(bar);
    var tb = el('table', 'tbl tim');
    parts.forEach(function (p) {
      var tr = el('tr');
      var idx = known.indexOf(p);
      var th = el('th');
      if (idx >= 0) th.appendChild(el('span', 'sw s' + idx));
      th.appendChild(document.createTextNode(p[0]));
      tr.appendChild(th);
      tr.appendChild(el('td', 'mono', p[1] === undefined || p[1] === null ? 'not available' : fmtMs(p[1])));
      tb.appendChild(tr);
    });
    var tot = el('tr');
    tot.appendChild(el('th', '', 'Total' + (r.redirects.length ? ' (with redirects)' : '')));
    tot.appendChild(el('td', 'mono', fmtMs(t.total)));
    tb.appendChild(tot);
    box.appendChild(tb);
    box.appendChild(el('p', 'note', 'DNS and connect are not available when the host is an IP address. Phases cover the last request when redirects were followed.'));
  }

  // ---- Wiring ----
  function loadRequest(spec) {
    state.req = spec;
    state.reqTab = 'params';
    drawUrlBar(); drawReqTabs(); drawReqPanel(); schedulePreview();
  }
  function doSend() {
    if (state.sending) return;
    state.sendId++;
    state.sending = true;
    drawSendState();
    status('Sending...');
    post({ type: 'send', id: state.sendId, request: state.req, env: state.activeEnv });
  }

  $('method').addEventListener('change', function () { state.req.method = $('method').value; changed(); });
  $('url').addEventListener('input', function () { state.req.url = $('url').value; changed(); });
  $('name').addEventListener('input', function () { state.req.name = $('name').value; });
  $('send').addEventListener('click', doSend);
  $('cancel').addEventListener('click', function () { post({ type: 'cancel' }); });
  $('env').addEventListener('change', function () { state.activeEnv = $('env').value; post({ type: 'setEnv', env: state.activeEnv }); schedulePreview(); });
  $('env-manage').addEventListener('click', openEnvEditor);
  $('env-save').addEventListener('click', saveEnvEditor);
  $('env-cancel').addEventListener('click', function () { $('env-dialog').hidden = true; });
  $('env-name').addEventListener('input', function () { if (editing && editing[envIndex]) { editing[envIndex].name = $('env-name').value; } });
  $('env-remove').addEventListener('click', function () { editing.splice(envIndex, 1); drawEnvEditor(Math.max(0, envIndex - 1)); });
  $('rail-collections').addEventListener('click', function () { state.rail = 'collections'; drawRail(); });
  $('rail-history').addEventListener('click', function () { state.rail = 'history'; drawRail(); });
  $('save').addEventListener('click', function () { post({ type: 'save', request: state.req }); });
  $('curl-import').addEventListener('click', function () { $('curl-dialog').hidden = false; $('curl-text').focus(); });
  $('curl-clip').addEventListener('click', function () { post({ type: 'importCurlClipboard' }); $('curl-dialog').hidden = true; });
  $('curl-go').addEventListener('click', function () { post({ type: 'importCurl', text: $('curl-text').value }); $('curl-dialog').hidden = true; $('curl-text').value = ''; });
  $('curl-cancel').addEventListener('click', function () { $('curl-dialog').hidden = true; });
  var copyAs = $('copy-as');
  DATA.targets.forEach(function (t) { var o = el('option', '', t.label); o.value = t.id; copyAs.appendChild(o); });
  $('copy-go').addEventListener('click', function () { post({ type: 'copyAs', target: copyAs.value, request: state.req, env: state.activeEnv }); });
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doSend(); }
    if (e.key === 'Escape') { $('env-dialog').hidden = true; $('curl-dialog').hidden = true; }
  });

  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (m.type === 'init') {
      state.envs = m.environments; state.activeEnv = m.activeEnv || ''; state.items = m.items; state.history = m.history; state.secretFlags = m.secretFlags || {};
      drawEnvSelect(); drawRail(); loadRequest(m.request); drawResponse(); drawSendState();
      if (m.send) doSend();
    } else if (m.type === 'loadRequest') {
      loadRequest(m.request);
      if (m.message) status(m.message, false);
      if (m.send) doSend();
    } else if (m.type === 'pickedFile') {
      if (m.target === 'body' && state.req.body.kind === 'file') state.req.body.path = m.path;
      else if (m.target.indexOf('multipart:') === 0 && state.req.body.kind === 'multipart') state.req.body.fields[Number(m.target.slice(10))].value = m.path;
      drawReqPanel(); changed();
    } else if (m.type === 'store') {
      state.envs = m.environments; state.activeEnv = m.activeEnv || ''; state.items = m.items; state.history = m.history; state.secretFlags = m.secretFlags || {};
      drawEnvSelect(); drawRail(); schedulePreview();
    } else if (m.type === 'preview') {
      var p = $('resolved');
      p.textContent = '';
      p.className = 'resolved';
      if (m.error) { p.className = 'resolved err'; p.appendChild(icon('x')); p.appendChild(document.createTextNode(m.error)); }
      else if (m.url) {
        if (m.usesVariables) p.appendChild(el('span', 'tagline', 'Will send to'));
        p.appendChild(el('span', 'mono ru', m.url));
      }
      (m.warnings || []).forEach(function (w) {
        var wl = el('div', 'resolved warn');
        wl.appendChild(icon('warn'));
        wl.appendChild(document.createTextNode(w));
        p.appendChild(wl);
      });
    } else if (m.type === 'response') {
      if (m.id !== state.sendId) return;
      state.sending = false; state.response = m.view; state.bodyMode = 'pretty';
      drawSendState(); drawResponse();
      status(m.view.status + ' ' + m.view.statusText + ' in ' + fmtMs(m.view.timings.total), false);
    } else if (m.type === 'failed') {
      state.sending = false; drawSendState();
      var box = $('res');
      state.response = null;
      drawResponse();
      box.textContent = '';
      var eb = el('div', 'errbox');
      var hd = el('div', 'head');
      hd.appendChild(icon(m.code === 'aborted' ? 'info' : 'x'));
      hd.appendChild(document.createTextNode(m.code === 'aborted' ? 'Request cancelled' : 'Request failed'));
      eb.appendChild(hd);
      eb.appendChild(el('div', 'errmsg', m.message));
      box.appendChild(eb);
      status(m.message, m.code !== 'aborted');
    } else if (m.type === 'status') {
      status(m.message, !!m.error);
    }
  });
  post({ type: 'ready' });
})();`;
}
