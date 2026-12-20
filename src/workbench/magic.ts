// Magic decode: peels layers of encoding one step at a time and explains each step.
// Pure logic, no VS Code imports and no network. Bounded: at most MAX_DEPTH steps, it stops when the output is
// not printable text, when it sees an output it has already produced, and when no decoder applies.

import { base64Decode } from "../tools/encoding/base64";
import { urlDecode } from "../tools/encoding/url";
import { htmlDecode, hexToText, unicodeUnescape } from "../tools/encoding/conversion";
import { decodeJwt } from "../tools/developer/jwt";

export const MAX_DEPTH = 5;
// Only the start of very large inputs is examined, so the check stays fast.
export const MAX_MAGIC_CHARS = 2_000_000;

export interface MagicStep {
  op: string; // what happened, such as "Base64 decode"
  toolId: string; // the Toolbox tool that does the same thing by hand
  output: string;
}

export type MagicStop = "done" | "depth" | "binary" | "loop" | "nothing";

export interface MagicResult {
  steps: MagicStep[];
  final: string;
  stopped: MagicStop;
  // What the final text looks like, so the view can offer the right tool next.
  finalKind: "json" | "text";
}

// Printable means no control characters other than tab, newline and carriage return, and no replacement character.
export function isPrintable(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0xfffd) return false;
    if (c < 32 && c !== 9 && c !== 10 && c !== 13) return false;
    if (c >= 0x7f && c < 0xa0) return false;
  }
  return true;
}

function looksJson(text: string): boolean {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return false;
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
}

// Bytes that decode fine but are not UTF-8 text are reported as binary, which stops the chain with a clear reason.
function binaryMarker(message: string): string | undefined {
  return /UTF-8/.test(message) ? String.fromCharCode(0xfffd) : undefined;
}

interface Decoder {
  op: string;
  toolId: string;
  apply: (text: string) => string | undefined;
}

const DECODERS: Decoder[] = [
  {
    op: "JWT payload",
    toolId: "jwt-payload",
    apply: (t) => {
      if (!/^(Bearer\s+)?eyJ[\w-]*\.[\w-]+\.[\w-]*$/.test(t.trim())) return undefined;
      const r = decodeJwt(t);
      return r.ok ? JSON.stringify(r.value.payload, null, 2) : undefined;
    }
  },
  {
    op: "JSON string",
    toolId: "json-unescape",
    apply: (t) => {
      const s = t.trim();
      if (s.length < 2 || s[0] !== '"' || s[s.length - 1] !== '"') return undefined;
      try {
        const v: unknown = JSON.parse(s);
        return typeof v === "string" ? v : undefined;
      } catch {
        return undefined;
      }
    }
  },
  {
    op: "URL decode",
    toolId: "url-decode",
    apply: (t) => {
      if (!/%[0-9A-Fa-f]{2}/.test(t)) return undefined;
      const r = urlDecode(t);
      return r.ok ? r.text : undefined;
    }
  },
  {
    op: "Unicode unescape",
    toolId: "unicode-decode",
    apply: (t) => {
      if (!/\\u[0-9a-fA-F]{4}/.test(t)) return undefined;
      const r = unicodeUnescape(t);
      return r.ok ? r.text : undefined;
    }
  },
  {
    op: "HTML entities decode",
    toolId: "html-decode",
    apply: (t) => {
      if (!/&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9a-fA-F]{1,6});/.test(t)) return undefined;
      const r = htmlDecode(t);
      return r.ok ? r.text : undefined;
    }
  },
  {
    op: "Hex decode",
    toolId: "hex-decode",
    apply: (t) => {
      const s = t.trim();
      const plain = /^(?:0x)?(?:[0-9a-fA-F]{2}){4,}$/.test(s);
      const spaced = /^(?:[0-9a-fA-F]{2}[ :,-]){3,}[0-9a-fA-F]{2}$/.test(s);
      if (!plain && !spaced) return undefined;
      const r = hexToText(s.replace(/[ :-]/g, ""));
      return r.ok ? r.text : binaryMarker(r.message);
    }
  },
  {
    op: "Base64 decode",
    toolId: "base64-decode",
    apply: (t) => {
      const s = t.replace(/\s+/g, "");
      if (s.length < 8 || /^\d+$/.test(s)) return undefined;
      if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(s)) return undefined;
      const r = base64Decode(s);
      return r.ok ? r.text : binaryMarker(r.message);
    }
  }
];

type Next = { kind: "step"; step: MagicStep } | { kind: "loop" | "binary" | "none" };

function nextStep(current: string, seen: Set<string>): Next {
  let sawBinary = false;
  for (const d of DECODERS) {
    const out = d.apply(current);
    if (out === undefined || out === current) continue;
    if (!isPrintable(out)) {
      sawBinary = true;
      continue;
    }
    if (seen.has(out)) return { kind: "loop" };
    return { kind: "step", step: { op: d.op, toolId: d.toolId, output: out } };
  }
  return { kind: sawBinary ? "binary" : "none" };
}

export function magicDecode(input: string, maxDepth: number = MAX_DEPTH): MagicResult {
  const limit = Math.max(0, Math.min(maxDepth, MAX_DEPTH));
  let current = input.length > MAX_MAGIC_CHARS ? input.slice(0, MAX_MAGIC_CHARS) : input;
  const seen = new Set<string>([current]);
  const steps: MagicStep[] = [];
  let stopped: MagicStop = "done";
  for (;;) {
    // Valid JSON is the natural end of a chain, so it is never decoded further.
    if (looksJson(current)) break;
    const next = nextStep(current, seen);
    if (next.kind === "step") {
      if (steps.length >= limit) {
        stopped = "depth";
        break;
      }
      seen.add(next.step.output);
      steps.push(next.step);
      current = next.step.output;
      continue;
    }
    stopped = next.kind === "none" ? (steps.length === 0 ? "nothing" : "done") : next.kind;
    break;
  }
  return { steps, final: current, stopped, finalKind: looksJson(current) ? "json" : "text" };
}

// "Base64 decode > URL decode > JSON", used as a reason line and in the status text.
export function describeChain(result: MagicResult): string {
  const names = result.steps.map((s) => s.op);
  if (result.finalKind === "json") names.push("JSON");
  return names.join(" > ");
}
