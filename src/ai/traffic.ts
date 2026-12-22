// Turns the traffic of one agent run into one readable entry per event, for verbose mode.
import { redact } from "./redact";
import type { RawPart } from "./runCli";

export interface TrafficEntry {
  time: string;
  /** Which way it went: command, stdin, stdout, stderr or exit. */
  part: RawPart;
  /** The event's own type, or the part when the line is not an event. */
  kind: string;
  summary: string;
  /** What expanding the entry shows. */
  body: string;
  /** The whole event, when `body` shortens it. This is what Copy takes. */
  full?: string;
  error: boolean;
}

const MAX_BODY = 100_000;
const MAX_SUMMARY = 140;
const LONG_LIST = 5;

type Json = Record<string, unknown>;
const object = (v: unknown): Json | undefined =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Json) : undefined;
const string = (v: unknown): string => (typeof v === "string" ? v : "");
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, MAX_SUMMARY);
const pretty = (v: unknown) => JSON.stringify(v, undefined, 2);

/** The text of a message's content blocks: what was said, which tool ran, or what it returned. */
function describeContent(content: unknown): { summary: string; error: boolean } {
  if (typeof content === "string") return { summary: content, error: false };
  const blocks = (Array.isArray(content) ? content : []).map(object).filter((b): b is Json => !!b);
  const summary = blocks.map((b) => {
    if (b.type === "tool_use") return `tool ${string(b.name)}`;
    if (b.type === "tool_result") {
      const said = typeof b.content === "string" ? b.content : describeContent(b.content).summary;
      return `${b.is_error ? "tool failed" : "tool result"}: ${said}`;
    }
    return string(b.text) || string(b.thinking) || string(b.type);
  });
  return { summary: summary.join(" · "), error: blocks.some((b) => b.is_error === true) };
}

function describe(event: Json): { kind: string; summary: string; error: boolean; body?: Json } {
  const type = string(event.type) || "json";
  const subtype = string(event.subtype);
  const kind = subtype && type === "system" ? subtype : type;
  const item = object(event.item);
  const nested = object(event.error);
  const message = string(event.message) || string(nested?.message) || string(event.error) || string(item?.message);
  const error =
    event.is_error === true ||
    !!event.error ||
    /error|failed|api_retry/.test(`${type} ${subtype} ${string(item?.type)}`) ||
    (typeof event.exit_code === "number" && event.exit_code !== 0);

  if (type === "system" && subtype === "init") {
    const counts: string[] = [];
    const body: Json = {};
    for (const [key, value] of Object.entries(event)) {
      if (Array.isArray(value) && value.length > LONG_LIST) {
        counts.push(`${value.length} ${key.replace(/_/g, " ")}`);
        body[key] = `${value.length} items (Copy has them all)`;
      } else body[key] = value;
    }
    return { kind, summary: [string(event.model), ...counts].filter(Boolean).join(" · "), error, body };
  }
  if (subtype === "api_retry") {
    const attempt = `attempt ${String(event.attempt ?? "?")} of ${String(event.max_retries ?? "?")}`;
    return { kind, summary: [attempt, message, String(event.error_status ?? "")].filter(Boolean).join(" · "), error };
  }
  if (subtype.startsWith("hook")) {
    const code = typeof event.exit_code === "number" ? `exit code ${event.exit_code}` : "";
    return { kind, summary: [string(event.hook_name), code].filter(Boolean).join(" · "), error };
  }
  const inner = object(event.message);
  if (inner) {
    const said = describeContent(inner.content);
    return { kind, summary: said.summary, error: error || said.error };
  }
  const summary =
    message ||
    string(event.result) ||
    string(item?.text) ||
    string(item?.command) ||
    string(item?.type) ||
    string(object(event.delta)?.text) ||
    string(object(event.event)?.type) ||
    subtype;
  return { kind, summary, error };
}

function entry(part: RawPart, text: string, time: string): TrafficEntry {
  const json = text.replace(/^data:\s*/, "");
  let event: Json | undefined;
  if (json.startsWith("{")) {
    try {
      event = object(JSON.parse(json));
    } catch {
      // Not an event: it is shown as it came.
    }
  }
  const cap = (s: string) => (s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}\n… cut at ${MAX_BODY} characters` : s);
  if (event) {
    const found = describe(event);
    const full = cap(redact(pretty(event)));
    const body = found.body ? cap(redact(pretty(found.body))) : full;
    return {
      time,
      part,
      kind: found.kind,
      summary: oneLine(redact(found.summary)),
      body,
      ...(body !== full ? { full } : {}),
      error: found.error || part === "stderr"
    };
  }
  const body = cap(redact(text));
  const failedExit = part === "exit" && !/^(exit code 0|HTTP 2\d\d)$/.test(text);
  return { time, part, kind: part, summary: oneLine(body), body, error: part === "stderr" || failedExit };
}

/** Collects the pieces of a run. Output arrives in chunks, so it is only read once a line is complete. */
export class Traffic {
  private readonly pending: Partial<Record<RawPart, string>> = {};
  constructor(private readonly clock: () => string = () => new Date().toTimeString().slice(0, 8)) {}

  push(part: RawPart, text: string, repeatInit = false): TrafficEntry[] {
    if (part !== "stdout" && part !== "stderr") {
      // Whatever was still waiting for its end of line came before this.
      const before = part === "exit" ? this.flush() : [];
      return [...before, entry(part, text, this.clock())];
    }
    const lines = ((this.pending[part] ?? "") + text).split("\n");
    let rest = lines.pop() ?? "";
    if (rest.length > MAX_BODY) {
      lines.push(rest);
      rest = "";
    }
    this.pending[part] = rest;
    const entries = lines.filter((l) => l.trim()).map((l) => entry(part, l.replace(/\r$/, ""), this.clock()));
    // A CLI that stays running repeats its start-up event for every message. The session did not start again.
    return repeatInit ? entries.map((e) => (e.kind === "init" ? { ...e, kind: "turn" } : e)) : entries;
  }

  flush(): TrafficEntry[] {
    return (["stdout", "stderr"] as const).flatMap((part) => {
      const rest = this.pending[part];
      this.pending[part] = "";
      return rest?.trim() ? [entry(part, rest, this.clock())] : [];
    });
  }
}
