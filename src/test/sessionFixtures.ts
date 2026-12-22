// Made-up session files, shaped like the ones Claude Code 2.1.355 writes. Nothing here is from a real session.
import * as fs from "node:fs";
import * as path from "node:path";
import { projectDirName } from "../ai/history";

let serial = 0;
const record = (type: string, more: object) =>
  JSON.stringify({ parentUuid: null, isSidechain: false, type, uuid: `u-${++serial}`, ...more });

export const userLine = (text: string, more: object = {}) =>
  record("user", { message: { role: "user", content: text }, ...more });
export const replyLine = (text: string, id = `msg-${serial}`, more: object = {}) =>
  record("assistant", { message: { id, role: "assistant", content: [{ type: "text", text }] }, ...more });
export const toolLine = (id: string, name: string, input: object) =>
  record("assistant", { message: { id: `msg-${id}`, content: [{ type: "tool_use", id, name, input }] } });
export const toolResultLine = (id: string, content = "done") =>
  record("user", { message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
/** The bulk of a real file: attachments that are not part of the conversation. */
export const attachmentLine = (text: string) => record("attachment", { attachment: { type: "environment", text } });

/** Writes one session. Its first line is given the working folder, as every message of a real one is. */
export function writeSession(claude: string, cwd: string, id: string, lines: string[], modified?: Date): string {
  const dir = path.join(claude, "projects", projectDirName(cwd));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  const meta = record("attachment", { attachment: { type: "date" }, cwd });
  const withCwd = lines.map((l) => {
    const o = JSON.parse(l.startsWith("{") && l.endsWith("}") ? l : "null");
    return o && (o.type === "user" || o.type === "assistant") ? JSON.stringify({ cwd, ...o }) : l;
  });
  fs.writeFileSync(file, [meta, ...withCwd].join("\n") + "\n");
  if (modified) fs.utimesSync(file, modified, modified);
  return file;
}
