// The cron builder of the Toolbox: its markup and its part of the webview script. The expression is kept
// in the text input, so the Cron tool itself does not change. The script shares the scope of client.ts and
// follows its rules: no template literals, no dollar-brace and no innerHTML.

import { CRON_FUNCTIONS } from "../tools/developer/cronBuilder";

export const CRON_DEFAULT = "0 9 * * 1-5";

export const CRON_PRESETS: readonly [string, string][] = [
  ["* * * * *", "Every minute"],
  ["*/5 * * * *", "Every 5 minutes"],
  ["0 * * * *", "Hourly"],
  ["0 0 * * *", "Daily at midnight"],
  ["0 9 * * 1-5", "Weekdays at 9"],
  ["0 0 * * 0", "Weekly on Sunday"],
  ["0 0 1 * *", "Monthly"],
  ["0 0 1 1 *", "Yearly"]
];

export const CRON_HTML = `<section id="cron-pane" class="pane pk" aria-label="Cron builder" hidden>
        <div class="pane-head"><span>Build or paste</span></div>
        <div class="pk-body">
          <input id="cron-expr" class="pk-hex cron-expr mono" type="text" spellcheck="false" autocomplete="off" aria-label="Cron expression: minute, hour, day of month, month, weekday">
          <div id="cron-presets" class="cron-chips" role="group" aria-label="Common schedules"></div>
          <div id="cron-fields"></div>
        </div>
      </section>`;

export function cronClientSource(): string {
  return (
    String.raw`
  // ---- Cron builder ----
  ` +
    CRON_FUNCTIONS.map((f) => f.toString()).join("\n  ") +
    String.raw`
  var CRON_DEFAULT = '` +
    CRON_DEFAULT +
    String.raw`';
  var CRON_PRESETS = ` +
    JSON.stringify(CRON_PRESETS) +
    String.raw`;
  var CRON_FIELDS = [
    { label: 'Minute', unit: 'minutes', min: 0, max: 59, step: 5 },
    { label: 'Hour', unit: 'hours', min: 0, max: 23, step: 2 },
    { label: 'Day of month', unit: 'days', min: 1, max: 31, step: 2 },
    { label: 'Month', unit: 'months', min: 1, max: 12, step: 3, names: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] },
    { label: 'Weekday', unit: 'weekdays', min: 0, max: 6, step: 2, names: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] }
  ];
  var cronRows = [];

  function cronName(f, n) { return f.names ? f.names[n - f.min] : String(n); }
  function cronParts() {
    var parts = (input.value.trim() || CRON_DEFAULT).split(/\s+/);
    return parts.length === 5 ? parts : ['*', '*', '*', '*', '*'];
  }
  function cronSet(expr) {
    input.value = expr;
    paintCron();
    request(false);
  }
  function cronWrite(index, choice) {
    var parts = cronParts();
    parts[index] = cronField(choice);
    cronSet(parts.join(' '));
  }
  function cronRead(index) {
    return cronChoice(cronParts()[index], CRON_FIELDS[index].min, CRON_FIELDS[index].max);
  }

  // Shows the expression in the controls, whether it was built here, typed or pasted.
  function paintCron() {
    var box = $('cron-expr');
    if (document.activeElement !== box) box.value = input.value.trim() || CRON_DEFAULT;
    var parts = cronParts();
    cronRows.forEach(function (row, i) {
      var c = cronRead(i);
      row.mode.value = c.mode;
      row.custom.hidden = c.mode !== 'custom';
      row.shown.textContent = parts[i];
      row.step.hidden = c.mode !== 'step';
      row.range.hidden = c.mode !== 'range';
      row.list.hidden = c.mode !== 'list';
      row.stepSelect.value = String(c.step);
      row.from.value = String(c.from);
      row.to.value = String(c.to);
      row.chips.forEach(function (chip) { chip.node.setAttribute('aria-pressed', String(c.list.indexOf(chip.value) >= 0)); });
    });
  }

  function cronSelect(label, values) {
    var s = el('select');
    s.setAttribute('aria-label', label);
    values.forEach(function (v) { var o = el('option', '', v[1]); o.value = v[0]; s.appendChild(o); });
    return s;
  }

  function cronRow(f, index) {
    var row = { chips: [] };
    var box = el('fieldset', 'cron-field');
    box.appendChild(el('legend', '', f.label));
    var head = el('div', 'cron-line');
    row.mode = cronSelect(f.label + ' rule', [['every', 'Every'], ['step', 'Every N'], ['range', 'From a range'], ['list', 'Chosen'], ['custom', 'As typed']]);
    row.custom = row.mode.lastChild;
    row.shown = el('span', 'mono dim');
    head.appendChild(row.mode);
    head.appendChild(row.shown);
    box.appendChild(head);

    var values = [];
    for (var n = f.min; n <= f.max; n++) values.push([String(n), cronName(f, n)]);
    var steps = [];
    for (var k = 1; k <= f.max; k++) steps.push([String(k), String(k)]);
    row.step = el('div', 'cron-line');
    row.stepSelect = cronSelect(f.label + ' interval', steps);
    row.step.appendChild(el('span', '', 'every'));
    row.step.appendChild(row.stepSelect);
    row.step.appendChild(el('span', '', f.unit));
    row.range = el('div', 'cron-line');
    row.from = cronSelect(f.label + ' from', values);
    row.to = cronSelect(f.label + ' to', values);
    row.range.appendChild(row.from);
    row.range.appendChild(el('span', '', 'to'));
    row.range.appendChild(row.to);
    row.list = el('div', 'cron-chips');
    row.list.setAttribute('role', 'group');
    row.list.setAttribute('aria-label', f.label + ' values');
    values.forEach(function (v) {
      var b = button('cron-chip', v[1]);
      var value = Number(v[0]);
      b.addEventListener('click', function () {
        var c = cronRead(index);
        var at = c.list.indexOf(value);
        if (at < 0) c.list.push(value);
        else if (c.list.length > 1) c.list.splice(at, 1);
        cronWrite(index, c);
      });
      row.chips.push({ node: b, value: value });
      row.list.appendChild(b);
    });
    [row.step, row.range, row.list].forEach(function (n) { box.appendChild(n); });

    row.mode.addEventListener('change', function () {
      var c = cronRead(index);
      if (row.mode.value === 'custom') return;
      c.mode = row.mode.value;
      if (c.mode === 'step') c.step = f.step;
      if (c.mode === 'list' && !c.list.length) c.list = [f.min];
      cronWrite(index, c);
    });
    row.stepSelect.addEventListener('change', function () { var c = cronRead(index); c.step = Number(row.stepSelect.value); cronWrite(index, c); });
    function rangeChanged() { var c = cronRead(index); c.from = Number(row.from.value); c.to = Number(row.to.value); cronWrite(index, c); }
    row.from.addEventListener('change', rangeChanged);
    row.to.addEventListener('change', rangeChanged);
    $('cron-fields').appendChild(box);
    return row;
  }

  function initCron() {
    CRON_PRESETS.forEach(function (p) {
      var b = button('cron-chip', p[1]);
      b.addEventListener('click', function () { cronSet(p[0]); });
      $('cron-presets').appendChild(b);
    });
    cronRows = CRON_FIELDS.map(cronRow);
    $('cron-expr').addEventListener('input', function () { input.value = $('cron-expr').value; paintCron(); request(false); });
    $('cron-expr').addEventListener('blur', paintCron);
  }
`
  );
}
