// The tools every agent shares. They run inside the extension, so passwords and tokens are never handed to an agent.
import { execFile } from "child_process";
import { redact } from "../ai/redact";
import { findFile, IndexedFile, related, searchSymbols, searchText } from "../index/indexer";
import { assertReadOnlySql, dbCommand, DbConnection, httpsBase, SshConnection, sshArgs } from "./validate";
import { limit } from "../limits";

export interface ToolDeps {
  ssh(): SshConnection[];
  db(): DbConnection[];
  secret(key: string): PromiseLike<string | undefined>;
  setting(key: string): string;
  index(): Promise<IndexedFile[]>;
  /** The full path of a client program, or an error that says how to install it. Defaults to the bare name. */
  program?(name: "ssh" | "psql" | "mysql" | "sqlite3"): string;
}

export interface Tool {
  name: string;
  description: string;
  readOnly: boolean;
  inputSchema: object;
  run(args: Record<string, string>, deps: ToolDeps): Promise<string>;
}

const MAX = 60000;

function exec(file: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { timeout: limit("tools.commandTimeoutSeconds") * 1000, maxBuffer: 4_000_000, env: { ...process.env, ...env } },
      (err, out, errOut) => {
        const seconds = limit("tools.commandTimeoutSeconds");
        if (err?.killed) reject(new Error(`Stopped after ${seconds} seconds (devtool.tools.commandTimeoutSeconds).`));
        else if (err && !out) reject(new Error(errOut.trim() || err.message));
        else resolve(`${out}${errOut ? `\n[stderr]\n${errOut}` : ""}${err ? `\n[exit ${err.code}]` : ""}`);
      }
    );
  });
}

function find<T extends { name: string }>(list: T[], name: string): T {
  const found = list.find((c) => c.name === name);
  if (!found) throw new Error(`No saved connection named "${name}". Use list_connections.`);
  return found;
}

async function getJson(url: string, headers: Record<string, string>): Promise<string> {
  const seconds = limit("tools.requestTimeoutSeconds");
  let res, body;
  try {
    res = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(seconds * 1000) });
    body = await res.text();
  } catch (e) {
    if ((e as Error).name !== "TimeoutError") throw e;
    throw new Error(`No answer after ${seconds} seconds (devtool.tools.requestTimeoutSeconds).`);
  }
  if (!res.ok) throw new Error(`Request failed (${res.status}): ${body.slice(0, 300)}`);
  return body;
}

async function need(deps: ToolDeps, key: string): Promise<string> {
  const value = await deps.secret(`devtool.token.${key}`);
  if (!value) throw new Error(`No ${key} token saved. Run "Dev Tool: Set Service Token" in VS Code.`);
  return value;
}

const github = async (deps: ToolDeps, path: string, accept = "application/vnd.github+json") =>
  getJson(`https://api.github.com${path}`, {
    authorization: `Bearer ${await need(deps, "github")}`,
    accept,
    "user-agent": "sv-devtools"
  });

const gitlab = async (deps: ToolDeps, path: string) =>
  getJson(`${httpsBase(deps.setting("gitlab.url") || "https://gitlab.com")}/api/v4${path}`, {
    "private-token": await need(deps, "gitlab")
  });

async function jira(deps: ToolDeps, path: string): Promise<string> {
  const auth = Buffer.from(`${deps.setting("jira.email")}:${await need(deps, "jira")}`).toString("base64");
  return getJson(`${httpsBase(deps.setting("jira.url"))}/rest/api/3${path}`, {
    authorization: `Basic ${auth}`,
    accept: "application/json"
  });
}

const schema = (...required: string[]) => ({
  type: "object",
  properties: Object.fromEntries(required.map((k) => [k, { type: "string" }])),
  required
});
const enc = encodeURIComponent;
const repoPath = (repo: string) => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some((p) => /^\.+$/.test(p)))
    throw new Error("repo must be owner/name.");
  return repo;
};
const filePath = (path: string) => {
  if (path.split("/").some((p) => p === "." || p === "..")) throw new Error("Invalid file path.");
  return path.split("/").map(enc).join("/");
};

export const TOOLS: Tool[] = [
  {
    name: "code_symbols",
    description: "Find classes, functions and types by name in the project and reference folders.",
    readOnly: true,
    inputSchema: schema("query"),
    run: async (a, d) => searchSymbols(await d.index(), a.query).join("\n") || "No symbol found."
  },
  {
    name: "code_search",
    description: "Search source text in the project and reference folders (plain text, not regex).",
    readOnly: true,
    inputSchema: schema("query"),
    run: async (a, d) => searchText(await d.index(), a.query).join("\n") || "No match."
  },
  {
    name: "code_related",
    description: "For one source file: what it imports, what imports it, and its symbols.",
    readOnly: true,
    inputSchema: schema("file"),
    run: async (a, d) => {
      const files = await d.index();
      const file = findFile(files, a.file);
      if (!file) return "That file is not in the index.";
      const { imports, importedBy } = related(files, file);
      const list = (l: IndexedFile[]) => l.map((f) => `- ${f.name}  [${f.path}]`).join("\n") || "- none";
      const symbols = file.symbols.map((s) => `- ${s.kind} ${s.name}:${s.line}`).join("\n") || "- none";
      return `${file.name}\n\nImports:\n${list(imports)}\n\nImported by:\n${list(importedBy)}\n\nSymbols:\n${symbols}`;
    }
  },
  {
    name: "list_connections",
    description: "List the saved SSH hosts and databases (no passwords).",
    readOnly: true,
    inputSchema: schema(),
    run: async (_a, d) => JSON.stringify({ ssh: d.ssh(), databases: d.db() }, null, 2)
  },
  {
    name: "ssh_run",
    description: "Run a shell command on a saved SSH host. Uses key or ssh-agent login. Can change the server.",
    readOnly: false,
    inputSchema: schema("connection", "command"),
    run: (a, d) =>
      exec(d.program?.("ssh") ?? "ssh", [
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=15",
        ...sshArgs(find(d.ssh(), a.connection)),
        a.command
      ])
  },
  {
    name: "db_query",
    description: "Run one read query on a saved database.",
    readOnly: false, // kept behind approval: the text check cannot prove a query is harmless
    inputSchema: schema("connection", "sql"),
    run: async (a, d) => {
      const c = find(d.db(), a.connection);
      const cmd = dbCommand(c, assertReadOnlySql(a.sql));
      const password = (await d.secret(`devtool.db.${c.name}`)) ?? "";
      return exec(d.program?.(cmd.file as "psql" | "mysql" | "sqlite3") ?? cmd.file, cmd.args, {
        PGPASSWORD: password,
        MYSQL_PWD: password,
        PGOPTIONS: "-c default_transaction_read_only=on"
      });
    }
  },
  {
    name: "github_search_code",
    description: "Search code on GitHub. Query may include repo:owner/name or org:name.",
    readOnly: true,
    inputSchema: schema("query"),
    run: (a, d) => github(d, `/search/code?per_page=20&q=${enc(a.query)}`, "application/vnd.github.text-match+json")
  },
  {
    name: "github_get_file",
    description: "Read a file or folder from a GitHub repository.",
    readOnly: true,
    inputSchema: schema("repo", "path"),
    run: (a, d) =>
      github(d, `/repos/${repoPath(a.repo)}/contents/${filePath(a.path)}`, "application/vnd.github.raw+json")
  },
  {
    name: "gitlab_search_code",
    description: "Search code in one GitLab project (group/name or id).",
    readOnly: true,
    inputSchema: schema("project", "query"),
    run: (a, d) => gitlab(d, `/projects/${enc(a.project)}/search?scope=blobs&search=${enc(a.query)}`)
  },
  {
    name: "gitlab_get_file",
    description: "Read a file from a GitLab project.",
    readOnly: true,
    inputSchema: schema("project", "path"),
    run: (a, d) => gitlab(d, `/projects/${enc(a.project)}/repository/files/${enc(a.path)}/raw?ref=HEAD`)
  },
  {
    name: "jira_get_issue",
    description: "Read one Jira issue by key.",
    readOnly: true,
    inputSchema: schema("key"),
    run: (a, d) => jira(d, `/issue/${enc(a.key)}`)
  },
  {
    name: "jira_search",
    description: "Search Jira issues with JQL.",
    readOnly: true,
    inputSchema: schema("jql"),
    run: (a, d) => jira(d, `/search/jql?maxResults=20&fields=summary,status,assignee&jql=${enc(a.jql)}`)
  }
];

export async function callTool(name: string, args: Record<string, unknown>, deps: ToolDeps): Promise<string> {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`Unknown tool: ${name}`);
  const text: Record<string, string> = {};
  for (const [k, v] of Object.entries(args ?? {})) text[k] = String(v);
  for (const k of (tool.inputSchema as { required: string[] }).required) {
    if (!text[k]) throw new Error(`Missing argument: ${k}`);
  }
  return redact(await tool.run(text, deps)).slice(0, MAX);
}
