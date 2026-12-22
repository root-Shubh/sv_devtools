// The chat agents: the four built in, plus any the person defines in Settings. Finds each one's program,
// arguments, working folder and environment, so nothing about how a tool is installed is assumed.
import * as vscode from "vscode";
import { claudeFolders, Folders } from "../claude/store";
import {
  AGENT_LABELS,
  AgentId,
  BuiltinId,
  CliId,
  CustomAgent,
  isSafePath,
  parseCustomAgents,
  safeArgs
} from "../ai/agents";
import { commandFor, expandPath, Located, locate } from "../ai/locate";
import * as os from "os";
import * as path from "path";
import { resolveClaudeFolder, samePath } from "../ai/history";
import { locateEnv } from "./programs";

export interface Agent {
  id: AgentId;
  label: string;
  kind: "cli" | "api" | "custom";
  cli?: CliId;
  custom?: CustomAgent;
}

const config = () => vscode.workspace.getConfiguration("devtool");
const workspace = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;

export const customAgents = () => parseCustomAgents(config().get<unknown>("ai.customAgents", []));

export function agents(): Agent[] {
  const builtin = (Object.keys(AGENT_LABELS) as BuiltinId[]).map((id): Agent =>
    id === "api" ? { id, label: AGENT_LABELS[id], kind: "api" } : { id, label: AGENT_LABELS[id], kind: "cli", cli: id }
  );
  return [
    ...builtin,
    ...customAgents().agents.map((custom): Agent => ({ id: custom.id, label: custom.label, kind: "custom", custom }))
  ];
}

export const agentById = (id: string | undefined): Agent => agents().find((a) => a.id === id) ?? agents()[0];

/** The setting that holds the location of a built-in CLI. */
export const pathSetting = (cli: CliId) => `ai.${cli}Path`;

export function findAgent(agent: Agent): Located | undefined {
  if (agent.kind === "api") return undefined;
  const env = locateEnv();
  if (agent.custom) return locate(agent.custom.command, env, agent.custom.command, workspace());
  const cli = agent.cli as CliId;
  return locate(cli, env, config().get<string>(pathSetting(cli), ""), workspace());
}

/** Thrown when an agent's program cannot be found. The chat offers to open the set-up. */
export class AgentNotFound extends Error {
  constructor(readonly agent: Agent) {
    const where = agent.custom
      ? `Check the command of "${agent.label}" in devtool.ai.customAgents.`
      : `Set its location in Settings (devtool.${pathSetting(agent.cli as CliId)}), or install it.`;
    super(`${agent.label} was not found on this computer. ${where}`);
  }
}

/** What to run for an agent. */
export function agentCommand(agent: Agent): string {
  const found = findAgent(agent);
  if (!found) throw new AgentNotFound(agent);
  const configured = agent.custom ? agent.custom.command : config().get<string>(pathSetting(agent.cli as CliId), "");
  return commandFor(agent.custom?.command ?? (agent.cli as string), found, configured);
}

/** Extra arguments for a built-in CLI, from devtool.ai.<cli>Args. */
export function extraArgs(agent: Agent): string[] {
  return agent.cli ? safeArgs(config().get<unknown>(`ai.${agent.cli}Args`, []), `devtool.ai.${agent.cli}Args`) : [];
}

/** Environment variables for an agent: devtool.ai.env, then the agent's own. */
export function agentEnv(agent: Agent): Record<string, string> {
  const raw = config().get<Record<string, unknown>>("ai.env", {});
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries({ ...raw, ...agent.custom?.env })) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || typeof value !== "string") {
      throw new Error(`devtool.ai.env: "${name}" must be a variable name with a text value.`);
    }
    env[name] = value;
  }
  // A chosen Claude Code folder is passed on, so that its sessions can be continued and new ones are kept there.
  // The folder Claude Code would use by itself is not: setting it also moves where it looks for its settings.
  const chosen = agent.cli === "claude" ? claudeConfigSetting() : undefined;
  if (chosen) {
    const own = env.CLAUDE_CONFIG_DIR ?? process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude");
    if (!samePath(chosen, own)) env.CLAUDE_CONFIG_DIR = chosen;
  }
  return env;
}

/** The folder devtool.claude.folder points at, or undefined when it is not set. */
export function claudeConfigSetting(): string | undefined {
  const value = config().get<string>("claude.folder", "");
  return value.trim() ? resolveClaudeFolder(expandPath(value, locateEnv(), workspace()), {}, os.homedir()) : undefined;
}

/**
 * The .claude folders: of the given project (else the open one), and the user's, which is the one chosen in
 * devtool.claude.folder, else CLAUDE_CONFIG_DIR (also from devtool.ai.env), else ~/.claude.
 */
export function claudeUserFolders(project = workspace()): Folders {
  const env: Record<string, string | undefined> = {
    ...process.env,
    ...config().get<Record<string, string>>("ai.env", {})
  };
  if (env.CLAUDE_CONFIG_DIR) {
    const known = { env: process.env, home: os.homedir() };
    env.CLAUDE_CONFIG_DIR = expandPath(env.CLAUDE_CONFIG_DIR, known, workspace());
  }
  const chosen = claudeConfigSetting();
  // Naming the default folder would also move where .claude.json is looked for.
  if (chosen && !samePath(chosen, env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"))) {
    env.CLAUDE_CONFIG_DIR = chosen;
  }
  return claudeFolders(os.homedir(), env, project);
}

/** The folder an agent runs in: its own setting, then devtool.ai.cwd, then the first open folder. */
export function agentCwd(agent: Agent): string | undefined {
  const value = agent.custom?.cwd ?? config().get<string>("ai.cwd", "");
  if (!value.trim()) return workspace();
  const dir = expandPath(value, locateEnv(), workspace());
  if (!isSafePath(dir)) throw new Error("The working folder has characters that are not safe on a command line.");
  return dir;
}
