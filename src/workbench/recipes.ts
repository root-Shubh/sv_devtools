// Recipes: an ordered list of Toolbox transforms run one after another, each step feeding the next.
// Pure logic, no VS Code imports. A recipe can be saved, exported as JSON text and imported again.
// Importing refuses unknown transform ids, so a recipe can never reach anything but the built-in transforms.

import { findTransform } from "./transforms";
import { runToolbox, Options } from "./views";

export const RECIPE_FORMAT = "devtool-recipe";
export const MAX_RECIPES = 50;
export const MAX_STEPS = 20;
export const MAX_NAME = 60;
export const MAX_EXTRA = 2000;
export const MAX_RECIPE_JSON = 20_000;
// Each intermediate output sent to the panel is cut to this many characters. The final output is never cut.
export const MAX_PREVIEW = 20_000;

export interface RecipeStep {
  id: string;
  enabled: boolean;
  extra?: string;
  options?: Options;
}

export interface Recipe {
  name: string;
  steps: RecipeStep[];
}

export type RecipeCheck = { ok: true; recipe: Recipe } | { ok: false; message: string };

function cleanOptions(value: unknown): Options | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const out: Options = {};
  let n = 0;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (n >= 10 || k.length > 40) break;
    if (typeof v === "boolean" || (typeof v === "string" && v.length <= 40)) {
      out[k] = v;
      n++;
    }
  }
  return n ? out : undefined;
}

// Checks any value and returns a clean recipe, or says what is wrong.
export function validateRecipe(value: unknown): RecipeCheck {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, message: "A recipe must be a JSON object." };
  }
  const v = value as Record<string, unknown>;
  const name = typeof v.name === "string" ? v.name.trim() : "";
  if (name === "") return { ok: false, message: "The recipe needs a name." };
  if (name.length > MAX_NAME) return { ok: false, message: `The name is longer than ${MAX_NAME} characters.` };
  if (!Array.isArray(v.steps)) return { ok: false, message: "The recipe needs a list of steps." };
  if (v.steps.length === 0) return { ok: false, message: "The recipe has no steps." };
  if (v.steps.length > MAX_STEPS) return { ok: false, message: `A recipe can have at most ${MAX_STEPS} steps.` };
  const steps: RecipeStep[] = [];
  for (let i = 0; i < v.steps.length; i++) {
    const raw: unknown = v.steps[i];
    const s = typeof raw === "string" ? { id: raw } : (raw as Record<string, unknown> | null);
    if (typeof s !== "object" || s === null || typeof s.id !== "string") {
      return { ok: false, message: `Step ${i + 1} has no transform id.` };
    }
    if (s.id === "recipe" || !findTransform(s.id))
      return { ok: false, message: `Step ${i + 1}: unknown transform "${s.id.slice(0, 60)}".` };
    const step: RecipeStep = { id: s.id, enabled: s.enabled !== false };
    if (typeof s.extra === "string" && s.extra !== "") {
      if (s.extra.length > MAX_EXTRA) return { ok: false, message: `Step ${i + 1}: the second input is too long.` };
      step.extra = s.extra;
    }
    const options = cleanOptions(s.options);
    if (options) step.options = options;
    steps.push(step);
  }
  return { ok: true, recipe: { name, steps } };
}

export function parseRecipeJson(text: string): RecipeCheck {
  if (text.length > MAX_RECIPE_JSON) return { ok: false, message: "That recipe text is too large." };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, message: "That is not valid JSON." };
  }
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const fmt = (value as Record<string, unknown>).format;
    if (fmt !== undefined && fmt !== RECIPE_FORMAT)
      return { ok: false, message: "That JSON is not a Dev Tool recipe." };
  }
  return validateRecipe(value);
}

export function exportRecipe(recipe: Recipe): string {
  return JSON.stringify({ format: RECIPE_FORMAT, version: 1, name: recipe.name, steps: recipe.steps }, null, 2);
}

const step = (id: string, extra: Partial<RecipeStep> = {}): RecipeStep => ({ id, enabled: true, ...extra });

export const BUILT_IN_RECIPES: readonly Recipe[] = [
  { name: "Decode JWT payload", steps: [step("jwt-payload")] },
  { name: "URL-decoded JSON pretty", steps: [step("url-decode"), step("json-format")] },
  { name: "Base64 JSON to TypeScript types", steps: [step("base64-decode"), step("json-to-ts")] },
  { name: "Epoch to ISO", steps: [step("epoch-to-iso")] },
  { name: "Query string to JSON", steps: [step("query-to-json")] }
];

export interface StepRun {
  index: number;
  id: string;
  label: string;
  status: "ok" | "error" | "skipped" | "not-run";
  output?: string; // cut to MAX_PREVIEW characters
  truncated?: boolean;
  chars?: number;
  message?: string;
  ms: number;
}

export interface RecipeRun {
  ok: boolean;
  steps: StepRun[];
  output: string; // the last good output
  failedAt?: number;
  message?: string;
  totalMs: number;
}

const ms = (start: number): number => Math.round((performance.now() - start) * 10) / 10;

// Runs the enabled steps in order. A disabled step passes its input through. The first error stops the chain
// and later steps are marked "not-run".
export function runRecipe(recipe: Recipe, input: string, now = new Date()): RecipeRun {
  const started = performance.now();
  const steps: StepRun[] = [];
  let current = input;
  let failedAt: number | undefined;
  let message: string | undefined;
  recipe.steps.forEach((s, index) => {
    const label = findTransform(s.id)?.label ?? s.id;
    if (failedAt !== undefined) {
      steps.push({ index, id: s.id, label, status: "not-run", ms: 0 });
      return;
    }
    if (!s.enabled) {
      steps.push({ index, id: s.id, label, status: "skipped", ms: 0 });
      return;
    }
    const t0 = performance.now();
    const r = runToolbox(s.id, current, s.extra ?? "", s.options ?? {}, now);
    if (!r.ok) {
      failedAt = index;
      message = r.message;
      steps.push({ index, id: s.id, label, status: "error", message: r.message, ms: ms(t0) });
      return;
    }
    current = r.text;
    const truncated = r.text.length > MAX_PREVIEW;
    steps.push({
      index,
      id: s.id,
      label,
      status: "ok",
      output: truncated ? r.text.slice(0, MAX_PREVIEW) : r.text,
      truncated,
      chars: r.text.length,
      ms: ms(t0)
    });
  });
  return { ok: failedAt === undefined, steps, output: current, failedAt, message, totalMs: ms(started) };
}
