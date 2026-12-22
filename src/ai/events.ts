// Turns each CLI's streaming output into one event shape for the activity view.
// Claude Code emits `--output-format stream-json`, Codex `exec --json`, Copilot plain text.
import type { CliId } from "./agents";

export type StepKind = "read" | "edit" | "run" | "search" | "tool";

export type AgentEvent =
  | { kind: "text"; text: string }
  | { kind: "step"; id: string; action: StepKind; label: string; file?: string; input?: string; diff?: string[] }
  | { kind: "stepDone"; id: string; ok: boolean; output?: string }
  | { kind: "meta"; model?: string; session?: string; tokens?: { input: number; output: number } }
  | { kind: "error"; message: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
const short = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .slice(0, 140);

const MAX_DETAIL = 4000;
const MAX_DIFF_LINES = 200;
const MAX_DIFF_CHARS = 8000;
const MAX_LINE = 500;

const detail = (text: string) =>
  text.length > MAX_DETAIL ? `${text.slice(0, MAX_DETAIL)}\n… cut at ${MAX_DETAIL} characters` : text;

const linesOf = (text: unknown) => {
  const lines = typeof text === "string" && text ? text.replace(/\r\n?/g, "\n").split("\n") : [];
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
};

/** One replacement as diff lines: "-" removed, "+" added, " " unchanged around them. */
function hunk(before: unknown, after: unknown): string[] {
  const a = linesOf(before);
  const b = linesOf(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const same = (lines: string[]) => lines.map((l) => ` ${l}`);
  return [
    ...same(a.slice(Math.max(0, start - 3), start)),
    ...a.slice(start, a.length - end).map((l) => `-${l}`),
    ...b.slice(start, b.length - end).map((l) => `+${l}`),
    ...same(a.slice(a.length - end, a.length - end + 3))
  ];
}

// Built from what the tool was asked to do, so it shows the change without reading any file.
function claudeDiff(name: string, input: any): string[] | undefined {
  let lines: string[] = [];
  if (name === "Edit") lines = hunk(input.old_string, input.new_string);
  else if (name === "Write") lines = hunk("", input.content);
  else if (name === "NotebookEdit") lines = hunk("", input.new_source);
  else if (name === "MultiEdit" && Array.isArray(input.edits)) {
    lines = input.edits.flatMap((e: any, i: number) => [...(i ? ["@"] : []), ...hunk(e?.old_string, e?.new_string)]);
  }
  if (!lines.length) return undefined;
  const out: string[] = [];
  let size = 0;
  for (const line of lines) {
    const cut = line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line;
    size += cut.length;
    if (out.length === MAX_DIFF_LINES || size > MAX_DIFF_CHARS) {
      out.push(`@… ${lines.length - out.length} more lines not shown`);
      break;
    }
    out.push(cut);
  }
  return out;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return detail(content);
  if (!Array.isArray(content)) return "";
  return detail(
    content
      .map((b: any) => (typeof b?.text === "string" ? b.text : ""))
      .filter(Boolean)
      .join("\n")
  );
}

const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0);

/** The tokens of one reply, or nothing when the CLI did not say. */
function tokens(input: number, output: number): AgentEvent[] {
  return input || output ? [{ kind: "meta", tokens: { input, output } }] : [];
}

function claudeStep(block: any): AgentEvent {
  const input = block.input ?? {};
  const file: string | undefined = input.file_path ?? input.notebook_path;
  const actions: Record<string, StepKind> = {
    Read: "read",
    Edit: "edit",
    MultiEdit: "edit",
    Write: "edit",
    NotebookEdit: "edit",
    Bash: "run",
    Grep: "search",
    Glob: "search",
    WebSearch: "search"
  };
  const what = file ?? input.command ?? input.pattern ?? input.query ?? "";
  const diff = claudeDiff(block.name, input);
  const given =
    typeof input.command === "string"
      ? input.command
      : !diff && Object.keys(input).length
        ? JSON.stringify(input, null, 2)
        : "";
  return {
    kind: "step",
    id: String(block.id),
    action: actions[block.name] ?? "tool",
    label: short(`${block.name} ${what}`),
    file,
    ...(given ? { input: detail(given) } : {}),
    ...(diff ? { diff } : {})
  };
}

/** The events in one record of Claude Code, from its output or from a session file. */
export function claudeEvents(e: any): AgentEvent[] {
  const content: any[] = Array.isArray(e.message?.content) ? e.message.content : [];
  if (e.type === "assistant") {
    return content.flatMap((b): AgentEvent[] => {
      if (b.type === "text") return [{ kind: "text", text: `${b.text}\n` }];
      return b.type === "tool_use" ? [claudeStep(b)] : [];
    });
  }
  if (e.type === "user") {
    return content
      .filter((b) => b.type === "tool_result")
      .map((b): AgentEvent => {
        const output = resultText(b.content);
        return { kind: "stepDone", id: String(b.tool_use_id), ok: !b.is_error, ...(output ? { output } : {}) };
      });
  }
  if (e.type === "system" && e.subtype === "init") {
    const model = typeof e.model === "string" ? e.model : undefined;
    const session = typeof e.session_id === "string" ? e.session_id : undefined;
    return model || session ? [{ kind: "meta", model, session }] : [];
  }
  if (e.type === "result") {
    const u = e.usage ?? {};
    const used = tokens(
      count(u.input_tokens) + count(u.cache_creation_input_tokens) + count(u.cache_read_input_tokens),
      count(u.output_tokens)
    );
    if (!e.is_error) return used;
    return [...used, { kind: "error", message: short(e.result ?? e.errors?.[0] ?? e.subtype) }];
  }
  return [];
}

function fromCodex(e: any): AgentEvent[] {
  if (e.type === "error" || e.type === "turn.failed") {
    return [{ kind: "error", message: short(e.message ?? e.error?.message ?? "Codex reported an error.") }];
  }
  if (e.type === "thread.started") {
    return typeof e.thread_id === "string" ? [{ kind: "meta", session: e.thread_id }] : [];
  }
  // Codex counts cached tokens inside input_tokens.
  if (e.type === "turn.completed") return tokens(count(e.usage?.input_tokens), count(e.usage?.output_tokens));
  const item = e.item;
  if (!item || !String(e.type).startsWith("item.")) return [];
  const done = e.type === "item.completed";
  if (item.type === "agent_message") return done ? [{ kind: "text", text: `${item.text ?? ""}\n` }] : [];
  const ok = item.status !== "failed" && !item.exit_code;
  const id = String(item.id);
  const steps: AgentEvent[] = [];
  if (item.type === "command_execution") {
    steps.push({ kind: "step", id, action: "run", label: short(item.command) });
  } else if (item.type === "file_change") {
    for (const [i, c] of (item.changes ?? []).entries()) {
      steps.push({ kind: "step", id: `${id}-${i}`, action: "edit", label: short(`${c.kind} ${c.path}`), file: c.path });
      if (done) steps.push({ kind: "stepDone", id: `${id}-${i}`, ok });
    }
    return steps;
  } else if (item.type === "mcp_tool_call") {
    steps.push({ kind: "step", id, action: "tool", label: short(`${item.server} ${item.tool}`) });
  } else if (item.type === "web_search") {
    steps.push({ kind: "step", id, action: "search", label: short(item.query) });
  } else {
    return [];
  }
  if (done) {
    const output = detail(String(item.aggregated_output ?? ""));
    steps.push({ kind: "stepDone", id, ok, ...(output ? { output } : {}) });
  }
  return steps;
}

// "text" is for any agent that just prints its answer (Copilot, and most custom commands).
export function createParser(cli: CliId | "text"): { push(chunk: string): AgentEvent[]; end(): AgentEvent[] } {
  if (cli === "copilot" || cli === "text") {
    return { push: (text) => [{ kind: "text", text }], end: () => [] };
  }
  const parse = (line: string): AgentEvent[] => {
    if (!line.trim()) return [];
    try {
      const event = JSON.parse(line);
      return cli === "claude" ? claudeEvents(event) : fromCodex(event);
    } catch {
      return [{ kind: "text", text: `${line}\n` }]; // not JSON: show it rather than lose it
    }
  };
  let pending = "";
  return {
    push(chunk) {
      pending += chunk;
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      return lines.flatMap(parse);
    },
    end() {
      const rest = pending;
      pending = "";
      return parse(rest);
    }
  };
}
