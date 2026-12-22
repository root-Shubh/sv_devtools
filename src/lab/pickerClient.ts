// The part of the Toolbox webview script that runs the Color tool picker: a colour wheel, a gradient
// square and a dropper on an image. It shares the scope of workbench/client.ts (input, extra, toolId,
// request, el, button, setStatus). The colour is kept in the text inputs, so the tool itself does not
// change. Same rules as that file: no template literals, no dollar-brace and no innerHTML.

import { PICKER_FUNCTIONS } from "./picker";

export const PICKER_DEFAULT = "#1f6feb";

export function pickerClientSource(): string {
  return (
    String.raw`
  // ---- Color picker ----
  ` +
    PICKER_FUNCTIONS.map((f) => f.toString()).join("\n  ") +
    String.raw`
  var PICKER_DEFAULT = '` +
    PICKER_DEFAULT +
    String.raw`';
  var pick = { mode: 'wheel', target: 'colour', color: hexToHsva(PICKER_DEFAULT), back: hexToHsva('#ffffff'), image: null, at: null };
  // What the picker last wrote, so that its own result coming back does not move the markers.
  var pickWrote = { colour: null, back: null };
  var wheelBase = null;

  function picked() { return pick.target === 'back' ? pick.back : pick.color; }

  // Redraws the markers and sliders from the state.
  function paintPicker() {
    var c = picked();
    var solid = hsvaToHex({ h: c.h, s: c.s, v: c.v, a: 1 });
    var wheel = $('pk-wheel'), ctx = wheel.getContext('2d');
    var size = wheel.width;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(wheelBase, 0, 0);
    ctx.globalAlpha = 1 - c.v;
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2, 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalAlpha = 1;
    var p = wheelPoint(c.h, c.s, 100);
    placeMark($('pk-wheel-mark'), p.x, p.y, solid);
    $('pk-square').style.backgroundColor = hsvaToHex({ h: c.h, s: 1, v: 1, a: 1 });
    $('pk-square').style.backgroundImage = 'linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)';
    placeMark($('pk-square-mark'), c.s * 100, (1 - c.v) * 100, solid);
    $('pk-hue').value = Math.round(c.h);
    $('pk-hue').style.backgroundImage = 'linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)';
    $('pk-value').value = Math.round(c.v * 100);
    $('pk-value').style.backgroundImage = 'linear-gradient(to right, #000, ' + hsvaToHex({ h: c.h, s: c.s, v: 1, a: 1 }) + ')';
    $('pk-alpha').value = Math.round(c.a * 100);
    $('pk-alpha').style.backgroundImage = 'linear-gradient(to right, transparent, ' + solid + ')';
    $('pk-chip').style.backgroundColor = hsvaToHex(c);
    if (document.activeElement !== $('pk-hex')) $('pk-hex').value = hsvaToHex(c);
    $('pk-wheel').setAttribute('aria-valuetext', 'Hue ' + Math.round(c.h) + ' degrees, saturation ' + Math.round(c.s * 100) + '%');
    $('pk-square').setAttribute('aria-valuetext', 'Saturation ' + Math.round(c.s * 100) + '%, brightness ' + Math.round(c.v * 100) + '%');
    $('pk-nobg').hidden = extra.value === '';
  }
  function placeMark(mark, left, top, color) {
    mark.style.left = left + '%';
    mark.style.top = top + '%';
    mark.style.backgroundColor = color;
  }

  // A choice made in the picker: show it and run the tool.
  function setPicked(change) {
    var c = picked();
    Object.keys(change).forEach(function (k) { c[k] = change[k]; });
    var hex = hsvaToHex(c);
    if (pick.target === 'back') { extra.value = hex; pickWrote.back = hex; }
    else { input.value = hex; pickWrote.colour = hex; }
    paintPicker();
    request(false);
  }

  // Follow a value that came from elsewhere, such as an editor selection or the HEX field.
  function syncPicker(v) {
    var colour = pickWrote.colour !== null && input.value === pickWrote.colour ? null : hexToHsva(v.hex, pick.color);
    if (colour) { pick.color = colour; pickWrote.colour = input.value; }
    if (v.background && !(pickWrote.back !== null && extra.value === pickWrote.back)) {
      pick.back = hexToHsva(v.background, pick.back) || pick.back;
      pickWrote.back = extra.value;
    }
    paintPicker();
  }

  function setPickerMode(mode) {
    pick.mode = mode;
    ['wheel', 'gradient', 'image'].forEach(function (m) {
      $('pk-tab-' + m).setAttribute('aria-pressed', String(m === mode));
      $('pk-mode-' + m).hidden = m !== mode;
    });
    $('pk-value-row').hidden = mode !== 'wheel';
    $('pk-hue-row').hidden = mode !== 'gradient';
  }
  function setPickerTarget(target) {
    pick.target = target;
    $('pk-for-colour').setAttribute('aria-pressed', String(target === 'colour'));
    $('pk-for-back').setAttribute('aria-pressed', String(target === 'back'));
    paintPicker();
  }

  // ---- Try the colour as a VS Code theme ----
  var themeKind = 'dark';
  function setThemeKind(kind) {
    themeKind = kind;
    $('pk-theme-dark').setAttribute('aria-pressed', String(kind === 'dark'));
    $('pk-theme-light').setAttribute('aria-pressed', String(kind === 'light'));
  }
  function initTheme() {
    $('pk-theme-dark').addEventListener('click', function () { setThemeKind('dark'); });
    $('pk-theme-light').addEventListener('click', function () { setThemeKind('light'); });
    $('pk-theme-try').addEventListener('click', function () {
      vscode.postMessage({ type: 'themeTry', input: input.value.trim() || PICKER_DEFAULT, mode: themeKind });
    });
    $('pk-theme-reset').addEventListener('click', function () { vscode.postMessage({ type: 'themeReset' }); });
    setThemeKind(document.body.classList.contains('vscode-light') ? 'light' : 'dark');
  }

  // Calls move(x, y, width, height) while the pointer is held down on the element.
  function dragOn(node, move) {
    function at(e) {
      var r = node.getBoundingClientRect();
      move(e.clientX - r.left, e.clientY - r.top, r.width, r.height);
    }
    node.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      e.preventDefault();
      node.focus();
      node.setPointerCapture(e.pointerId);
      at(e);
    });
    node.addEventListener('pointermove', function (e) { if (node.hasPointerCapture(e.pointerId)) at(e); });
  }
  function arrows(node, move) {
    node.addEventListener('keydown', function (e) {
      var d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      move(d[0], d[1], e.shiftKey ? 10 : 1);
    });
  }

  // ---- Dropper on an image ----
  function loadImage(file) {
    if (!file) return;
    createImageBitmap(file).then(function (bitmap) {
      var scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      var canvas = $('pk-image');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      var ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      pick.image = ctx;
      pick.at = { x: Math.floor(canvas.width / 2), y: Math.floor(canvas.height / 2) };
      $('pk-image-area').hidden = false;
      setPickerMode('image');
      drawLoupe(pick.at);
      setStatus('Image loaded. Click it to pick a colour.', 'okc');
    }, function () { setStatus('That file is not an image that can be opened. Try PNG, JPEG, GIF, WebP or BMP.', 'err'); });
  }
  function pixelHsva(at) {
    var d = pick.image.getImageData(at.x, at.y, 1, 1).data;
    var hex2 = function (n) { return (n < 16 ? '0' : '') + n.toString(16); };
    return hexToHsva('#' + hex2(d[0]) + hex2(d[1]) + hex2(d[2]) + (d[3] < 255 ? hex2(d[3]) : ''), picked());
  }
  // An enlarged view of the pixels around a point, with the middle one outlined.
  function drawLoupe(at) {
    var loupe = $('pk-loupe'), ctx = loupe.getContext('2d');
    var n = 11, cell = loupe.width / n;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, loupe.width, loupe.height);
    ctx.drawImage($('pk-image'), at.x - 5, at.y - 5, n, n, 0, 0, loupe.width, loupe.height);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.strokeRect(5 * cell, 5 * cell, cell, cell);
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#fff';
    ctx.strokeRect(5 * cell, 5 * cell, cell, cell);
    $('pk-under').textContent = hsvaToHex(pixelHsva(at));
  }
  function imagePoint(e) {
    var canvas = $('pk-image'), r = canvas.getBoundingClientRect();
    return pixelAt(e.clientX - r.left, e.clientY - r.top, r.width, r.height, canvas.width, canvas.height);
  }

  function initPicker() {
    // The wheel at full brightness is drawn once. Lower brightness is black laid over it.
    var size = $('pk-wheel').width;
    wheelBase = document.createElement('canvas');
    wheelBase.width = wheelBase.height = size;
    var bctx = wheelBase.getContext('2d');
    var img = bctx.createImageData(size, size);
    for (var y = 0; y < size; y++) {
      for (var x = 0; x < size; x++) {
        var w = wheelAt(x + 0.5, y + 0.5, size);
        var edge = size / 2 - Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2);
        var rgb = hsvToRgb(w.h, w.s, 1);
        var i = (y * size + x) * 4;
        img.data[i] = rgb[0];
        img.data[i + 1] = rgb[1];
        img.data[i + 2] = rgb[2];
        img.data[i + 3] = Math.max(0, Math.min(1, edge)) * 255;
      }
    }
    bctx.putImageData(img, 0, 0);

    dragOn($('pk-wheel'), function (x, y, w) { setPicked(wheelAt(x, y, w)); });
    arrows($('pk-wheel'), function (dx, dy, step) {
      var c = picked();
      setPicked({ h: (c.h + dx * step + 360) % 360, s: Math.min(1, Math.max(0, c.s - (dy * step) / 100)) });
    });
    dragOn($('pk-square'), function (x, y, w, h) { setPicked(squareAt(x, y, w, h)); });
    arrows($('pk-square'), function (dx, dy, step) {
      var c = picked();
      setPicked({ s: Math.min(1, Math.max(0, c.s + (dx * step) / 100)), v: Math.min(1, Math.max(0, c.v - (dy * step) / 100)) });
    });
    $('pk-hue').addEventListener('input', function () { setPicked({ h: Number($('pk-hue').value) }); });
    $('pk-value').addEventListener('input', function () { setPicked({ v: Number($('pk-value').value) / 100 }); });
    $('pk-alpha').addEventListener('input', function () { setPicked({ a: Number($('pk-alpha').value) / 100 }); });
    $('pk-hex').addEventListener('input', function () {
      var typed = $('pk-hex').value;
      if (pick.target === 'back') { extra.value = typed; pickWrote.back = null; }
      else { input.value = typed; pickWrote.colour = null; }
      request(false);
    });
    $('pk-hex').addEventListener('blur', paintPicker);
    ['wheel', 'gradient', 'image'].forEach(function (m) {
      $('pk-tab-' + m).addEventListener('click', function () { setPickerMode(m); });
    });
    $('pk-for-colour').addEventListener('click', function () { setPickerTarget('colour'); });
    $('pk-for-back').addEventListener('click', function () { setPickerTarget('back'); });
    $('pk-nobg').addEventListener('click', function () {
      extra.value = '';
      pickWrote.back = null;
      pick.back = hexToHsva('#ffffff');
      setPickerTarget('colour');
      request(true);
    });

    var file = $('pk-file'), canvas = $('pk-image'), drop = $('pk-mode-image');
    $('pk-open').addEventListener('click', function () { file.click(); });
    file.addEventListener('change', function () { loadImage(file.files[0]); file.value = ''; });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); });
    drop.addEventListener('drop', function (e) { e.preventDefault(); loadImage(e.dataTransfer.files[0]); });
    document.addEventListener('paste', function (e) {
      if (toolId !== 'color' || !e.clipboardData) return;
      var item = Array.prototype.filter.call(e.clipboardData.items, function (it) { return it.type.indexOf('image/') === 0; })[0];
      if (!item) return;
      e.preventDefault();
      loadImage(item.getAsFile());
    });
    canvas.addEventListener('pointermove', function (e) { if (pick.image) drawLoupe(imagePoint(e)); });
    canvas.addEventListener('pointerleave', function () { if (pick.image) drawLoupe(pick.at); });
    canvas.addEventListener('pointerdown', function (e) {
      if (!pick.image || e.button !== 0) return;
      pick.at = imagePoint(e);
      drawLoupe(pick.at);
      setPicked(pixelHsva(pick.at));
    });
    arrows(canvas, function (dx, dy, step) {
      if (!pick.image) return;
      pick.at = { x: Math.min(canvas.width - 1, Math.max(0, pick.at.x + dx * step)), y: Math.min(canvas.height - 1, Math.max(0, pick.at.y + dy * step)) };
      drawLoupe(pick.at);
    });
    canvas.addEventListener('keydown', function (e) {
      if (!pick.image || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      setPicked(pixelHsva(pick.at));
    });
    initTheme();
    setPickerMode('wheel');
    paintPicker();
  }
`
  );
}
