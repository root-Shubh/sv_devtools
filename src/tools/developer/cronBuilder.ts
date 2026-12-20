// The choices of the cron builder and the text of each field. Pure functions with no imports: the Toolbox
// webview embeds them with toString().

export interface CronChoice {
  mode: "every" | "step" | "range" | "list" | "custom";
  step: number;
  from: number;
  to: number;
  list: number[];
  text: string; // the field as written, kept for "custom"
}

// Reads one field. Anything the controls cannot show, such as 1-10/2, is kept as "custom".
export function cronChoice(text: string, min: number, max: number): CronChoice {
  const c: CronChoice = { mode: "custom", step: 2, from: min, to: max, list: [], text };
  const inRange = (n: number): boolean => n >= min && n <= max;
  const step = /^\*\/(\d+)$/.exec(text);
  const range = /^(\d+)-(\d+)$/.exec(text);
  if (text === "*") c.mode = "every";
  else if (step && Number(step[1]) >= 1 && Number(step[1]) <= max) {
    c.mode = "step";
    c.step = Number(step[1]);
  } else if (range && inRange(Number(range[1])) && inRange(Number(range[2])) && Number(range[1]) <= Number(range[2])) {
    c.mode = "range";
    c.from = Number(range[1]);
    c.to = Number(range[2]);
  } else if (/^\d+(,\d+)*$/.test(text) && text.split(",").map(Number).every(inRange)) {
    c.mode = "list";
    c.list = text.split(",").map(Number);
  }
  return c;
}

export function cronField(c: CronChoice): string {
  if (c.mode === "every") return "*";
  if (c.mode === "step") return "*/" + c.step;
  if (c.mode === "range") return Math.min(c.from, c.to) + "-" + Math.max(c.from, c.to);
  if (c.mode === "list" && c.list.length)
    return c.list
      .slice()
      .sort((a, b) => a - b)
      .join(",");
  return c.mode === "list" ? "*" : c.text;
}

export const CRON_FUNCTIONS = [cronChoice, cronField];
