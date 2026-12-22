// Turns each CLI's streaming output into one event shape for the activity view.
// Claude Code emits `--output-format stream-json`, Codex `exec --json`, Copilot plain text.
import type { CliId } from "./agents";

export type StepKind = "read" | "edit" | "run" | "search" | "tool";

export type AgentEvent =
  | { kind: "text"; text: string }
  | { kind: "step"; id: string; action: StepKind; label: string; file?: string }
  | { kind: "stepDone"; id: string; ok: boolean }
  | { kind: "error"; message: string };

/* eslint-disable @typescript-eslint/no-explicit-any */
const short = (s: unknown) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .slice(0, 140);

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
  const detail = file ?? input.command ?? input.pattern ?? input.query ?? "";
  return {
    kind: "step",
    id: String(block.id),
    action: actions[block.name] ?? "tool",
    label: short(`${block.name} ${detail}`),
    file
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
      .map((b): AgentEvent => ({ kind: "stepDone", id: String(b.tool_use_id), ok: !b.is_error }));
  }
  if (e.type === "result" && e.is_error) {
    return [{ kind: "error", message: short(e.result ?? e.errors?.[0] ?? e.subtype) }];
  }
  return [];
}

function fromCodex(e: any): AgentEvent[] {
  if (e.type === "error" || e.type === "turn.failed") {
    return [{ kind: "error", message: short(e.message ?? e.error?.message ?? "Codex reported an error.") }];
  }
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
  if (done) steps.push({ kind: "stepDone", id, ok });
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
