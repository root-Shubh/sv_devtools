// Finds the programs Dev Tool starts: the SSH and database clients, and the AI agents' command line tools.
// Locations come from Settings first, then the PATH, then the usual install folders.
import * as vscode from "vscode";
import * as fs from "fs";
import * as os from "os";
import { commandFor, Located, locate, LocateEnv } from "../ai/locate";
import { installHint, TOOL_INFO, ToolId } from "../mcp/requirements";

export const locateEnv = (): LocateEnv => ({
  platform: process.platform,
  env: process.env,
  home: os.homedir(),
  exists: (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  }
});

const workspace = () => vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
export const setting = (key: string) => vscode.workspace.getConfiguration("devtool").get<string>(key, "").trim();

/** A client program that Connections needs. */
export class MissingTool extends Error {
  constructor(readonly tool: ToolId) {
    super(missingText(tool));
  }
}

function missingText(tool: ToolId): string {
  const info = TOOL_INFO[tool];
  const custom = setting(info.setting);
  const lead = custom ? `${info.label} was not found at "${custom}".` : `${info.label} was not found on this computer.`;
  return `${lead} ${installHint(tool, process.platform)} If it is installed elsewhere, set devtool.${info.setting}.`;
}

export const findTool = (tool: ToolId): Located | undefined =>
  locate(tool, locateEnv(), setting(TOOL_INFO[tool].setting), workspace());

/** What to run for a client program. Throws a MissingTool error that says how to get it. */
export function toolProgram(tool: ToolId): { command: string; found: Located } {
  const found = findTool(tool);
  if (!found) throw new MissingTool(tool);
  return { command: commandFor(tool, found, setting(TOOL_INFO[tool].setting)), found };
}

/** Finds any program by name, such as the first word of devtool.ssh.command. */
export const findProgram = (name: string): Located | undefined => locate(name, locateEnv(), "", workspace());
