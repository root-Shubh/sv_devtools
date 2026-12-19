// Tool view registry for the Toolbox. Pure logic, no VS Code imports.
// Each tool declares which kind of result it produces and which options it offers. The webview shell
// picks a renderer from that declaration; tools without an entry use the generic two-pane text view.
// Also holds the command bar search (fuzzy match and ranking) and the relative time helper. Those
// functions are self-contained on purpose: the webview script embeds their source, so the code that
// runs in the panel is the code that is unit tested.

import { TRANSFORMS, Transform } from "./transforms";
import { LAB_VIEWS } from "../lab/options";

export type ResultKind =
  | "text"
  | "json"
  | "jwt"
  | "diff"
  | "jsondiff"
  | "timestamp"
  | "chips"
  | "magic"
  | "recipe"
  | "color"
  | "palette"
  | "tokens"
  | "table";

export type ToolOption =
  | { id: string; label: string; type: "choice"; choices: { value: string; label: string }[]; default: string }
  | { id: string; label: string; type: "toggle"; default: boolean };

export interface ViewSpec {
  result: ResultKind;
  options?: ToolOption[];
}

const INDENT: ToolOption = {
  id: "indent",
  label: "Indent",
  type: "choice",
  choices: [
    { value: "2", label: "2" },
    { value: "4", label: "4" },
    { value: "tab", label: "Tab" }
  ],
  default: "2"
};

const DIFF_OPTIONS: ToolOption[] = [
  { id: "ignoreWhitespace", label: "Ignore whitespace", type: "toggle", default: false },
  { id: "ignoreCase", label: "Ignore case", type: "toggle", default: false }
];

export const TOOL_VIEWS: Readonly<Record<string, ViewSpec>> = {
  "json-format": { result: "json", options: [INDENT] },
  "json-validate": { result: "json" },
  "jwt-decode": { result: "jwt" },
  "text-compare": { result: "diff", options: DIFF_OPTIONS },
  "json-diff": { result: "jsondiff" },
  timestamp: { result: "timestamp" },
  sha256: { result: "chips" },
  md5: { result: "chips" },
  sha512: { result: "chips" },
  "base64-encode": { result: "chips" },
  "base64-decode": { result: "chips" },
  "url-encode": { result: "chips" },
  "url-decode": { result: "chips" },
  magic: { result: "magic" },
  recipe: { result: "recipe" },
  ...LAB_VIEWS
};

export function viewSpecFor(id: string): ViewSpec {
  return TOOL_VIEWS[id] ?? { result: "text" };
}

export interface ToolMeta {
  id: string;
  label: string;
  group: string;
  hint?: string;
  extra?: string;
  generator?: boolean;
  result: ResultKind;
  options?: ToolOption[];
}

// What the webview receives: each transform joined with its view declaration.
export function describeTools(transforms: readonly Transform[] = TRANSFORMS): ToolMeta[] {
  return transforms.map((t) => {
    const spec = viewSpecFor(t.id);
    return {
      id: t.id,
      label: t.label,
      group: t.group,
      hint: t.hint,
      extra: t.extra,
      generator: t.generator,
      result: spec.result,
      options: spec.options
    };
  });
}

// Option values the user has not changed fall back to the declared defaults.
export function optionDefaults(id: string): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const o of viewSpecFor(id).options ?? []) out[o.id] = o.default;
  return out;
}

// ---- Command bar search. Keep these functions free of outside references. ----

// Subsequence match. Returns -1 when the query does not match, otherwise a score (higher is better).
// Rewards a prefix, matches at the start of a word, runs of consecutive characters and a contiguous hit.
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (q === "") return 0;
  let score = 0;
  let from = 0;
  let previous = -2;
  for (let i = 0; i < q.length; i++) {
    const at = t.indexOf(q[i], from);
    if (at < 0) return -1;
    score += 1;
    if (at === previous + 1) score += 5;
    if (at === 0) score += 15;
    else if (/[\s\-_/.(]/.test(t[at - 1])) score += 8;
    previous = at;
    from = at + 1;
  }
  if (t.indexOf(q) >= 0) score += 20;
  return score - t.length * 0.01;
}

export interface RankedTool {
  tool: { id: string; label: string; group: string; hint?: string };
  section: string;
}

// Orders tools for the command bar. With no query: favourites, then recent, then everything else.
// With a query: best fuzzy match first, nudged up for favourites and recently used tools.
export function rankTools(
  tools: { id: string; label: string; group: string; hint?: string }[],
  query: string,
  favorites: string[],
  recent: string[]
): RankedTool[] {
  const q = query.trim();
  if (q === "") {
    const byId: Record<string, { id: string; label: string; group: string; hint?: string }> = {};
    for (const t of tools) byId[t.id] = t;
    const out: RankedTool[] = [];
    const seen: Record<string, boolean> = {};
    for (const id of favorites) {
      if (byId[id] && !seen[id]) {
        seen[id] = true;
        out.push({ tool: byId[id], section: "Favourites" });
      }
    }
    for (const id of recent) {
      if (byId[id] && !seen[id]) {
        seen[id] = true;
        out.push({ tool: byId[id], section: "Recent" });
      }
    }
    for (const t of tools) {
      if (!seen[t.id]) out.push({ tool: t, section: "All tools" });
    }
    return out;
  }
  const scored: { tool: { id: string; label: string; group: string; hint?: string }; score: number; order: number }[] =
    [];
  tools.forEach((t, order) => {
    const best = Math.max(fuzzyScore(q, t.label), fuzzyScore(q, t.group + " " + t.label) - 5, fuzzyScore(q, t.id) - 5);
    if (best < 0) return;
    let score = best;
    if (favorites.indexOf(t.id) >= 0) score += 15;
    const r = recent.indexOf(t.id);
    if (r >= 0) score += Math.max(1, 8 - r);
    scored.push({ tool: t, score, order });
  });
  scored.sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.map((s) => ({ tool: s.tool, section: "Results" }));
}

// True when the text reads like a search for a tool (it appears inside a tool name, id or group), so the command bar
// should not try to detect what the text is. Long text is never a tool search.
export function isToolQuery(query: string, tools: { id: string; label: string; group: string }[]): boolean {
  const q = query.trim().toLowerCase();
  if (q.length === 0) return true;
  if (q.length > 40) return false;
  for (const t of tools) {
    if (t.label.toLowerCase().indexOf(q) >= 0 || t.id.toLowerCase().indexOf(q) >= 0 || t.group.toLowerCase() === q)
      return true;
  }
  return false;
}

// "in 5 hours", "3 days ago", "just now". Whole units, rounded down.
export function relativeTime(targetMs: number, nowMs: number): string {
  const diff = targetMs - nowMs;
  const abs = Math.abs(diff);
  if (abs < 5000) return "just now";
  const units: [string, number][] = [
    ["year", 365 * 86400000],
    ["month", 30 * 86400000],
    ["day", 86400000],
    ["hour", 3600000],
    ["minute", 60000],
    ["second", 1000]
  ];
  for (const [name, size] of units) {
    if (abs >= size) {
      const n = Math.floor(abs / size);
      const label = n + " " + name + (n === 1 ? "" : "s");
      return diff > 0 ? "in " + label : label + " ago";
    }
  }
  return "just now";
}
