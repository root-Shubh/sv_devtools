// The list of past Claude Code sessions: where they are, which were listed, and choosing the folder.
import * as vscode from "vscode";
import * as os from "os";
import * as path from "path";
import { findSession, resolveClaudeFolder, SessionFile, SessionRow, SessionStore } from "../ai/history";
import { expandPath } from "../ai/locate";
import { agentById, agentCwd, claudeConfigSetting } from "./agentConfig";

export interface ListRequest {
  seq: number;
  query: string;
  /** Every project, not only the open folders. */
  all: boolean;
}

const LIMIT = 200;

export class PastSessions {
  private readonly store = new SessionStore();
  /** The sessions the extension has listed. A page can only ask for one of these. */
  private readonly listed = new Set<string>();
  private readonly running = new Map<vscode.Webview, AbortController>();

  /** The Claude Code folder sessions are read from. */
  folder(): string {
    const env = vscode.workspace.getConfiguration("devtool").get<Record<string, string>>("ai.env", {});
    return claudeConfigSetting() ?? resolveClaudeFolder(undefined, { ...process.env, ...env }, os.homedir());
  }

  has(id: unknown): id is string {
    return typeof id === "string" && this.listed.has(id);
  }

  find(id: string): Promise<SessionFile | undefined> {
    return findSession(this.folder(), id);
  }

  cancel(webview: vscode.Webview): void {
    this.running.get(webview)?.abort();
    this.running.delete(webview);
  }

  /** Posts the sessions to one page as they are found. A newer request from that page replaces this one. */
  async list(webview: vscode.Webview, request: ListRequest): Promise<void> {
    this.cancel(webview);
    const abort = new AbortController();
    this.running.set(webview, abort);
    const { seq, query } = request;
    let rows: object[] = [];
    let posted = Date.now();
    let found = 0;
    let looked = 0;
    let total = 0;
    let reset = true;
    let note = "";
    let all = request.all;
    let folder = "";
    const post = (done: boolean) => {
      if (abort.signal.aborted) return;
      void webview.postMessage({
        type: "sessions",
        seq,
        rows,
        reset,
        done,
        all,
        looked,
        total,
        folder,
        note
      });
      rows = [];
      reset = false;
      posted = Date.now();
    };
    let workspace: string[] = [];
    const run = () =>
      this.store.list(folder, {
        folders: all ? undefined : workspace,
        query,
        signal: abort.signal,
        limit: LIMIT,
        onRow: (row: SessionRow) => {
          found++;
          this.listed.add(row.id);
          rows.push({
            id: row.id,
            title: row.title,
            modified: row.modified,
            count: row.count,
            project: row.cwd ? path.basename(row.cwd) || row.cwd : "",
            cwd: row.cwd ?? "",
            snippet: row.snippet
          });
        },
        onProgress: (n, of) => {
          looked = n;
          total = of;
          if (Date.now() - posted > 150) post(false);
        }
      });
    try {
      folder = this.folder();
      const cwd = agentCwd(agentById("claude"));
      workspace = [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath), ...(cwd ? [cwd] : [])];
      all ||= !workspace.length;
      post(false);
      let more = await run();
      if (!found && !all && !query.trim()) {
        all = true;
        note = "No sessions for this folder, so all projects are shown.";
        more = await run();
      }
      if (more) note = `The newest ${LIMIT} are shown. Search to narrow the list.`;
      post(true);
    } catch (err) {
      // Said in the list itself: an error in the chat would end the reply that may be running.
      note = `The sessions could not be read: ${err instanceof Error ? err.message : err}`;
      post(true);
    } finally {
      if (this.running.get(webview) === abort) this.running.delete(webview);
    }
  }

  /** Asks for the Claude Code folder and saves it. */
  async chooseFolder(): Promise<boolean> {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      defaultUri: vscode.Uri.file(os.homedir()),
      title: "Choose the .claude folder",
      openLabel: "Use this folder"
    });
    if (!picked?.length) return false;
    const chosen = expandPath(picked[0].fsPath, { env: process.env, home: os.homedir() });
    const folder = resolveClaudeFolder(chosen, {}, os.homedir());
    await vscode.workspace
      .getConfiguration("devtool")
      .update("claude.folder", folder, vscode.ConfigurationTarget.Global);
    return true;
  }
}
