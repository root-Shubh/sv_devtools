// "Dev Tool: Set Up Chat Agents": point each agent at its program, change its arguments, add your own agent,
// and test it, all without editing settings.json. Everything is saved to Settings, in the user's own scope.
import { limit } from "../limits";
import * as vscode from "vscode";
import {
  CustomAgent,
  isBuiltin,
  joinArgs,
  OutputFormat,
  parseCustomAgents,
  PromptVia,
  safeArgs,
  splitArgs
} from "../ai/agents";
import {
  Agent,
  agentById,
  agentCommand,
  agentCwd,
  agentEnv,
  agents,
  customAgents,
  findAgent,
  pathSetting
} from "./agentConfig";

const config = () => vscode.workspace.getConfiguration("devtool");
const save = (key: string, value: unknown) => config().update(key, value, vscode.ConfigurationTarget.Global);
const fail = (e: unknown) =>
  void vscode.window.showErrorMessage(`Dev Tool: ${e instanceof Error ? e.message : String(e)}`);

async function browse(title: string): Promise<string | undefined> {
  const picked = await vscode.window.showOpenDialog({ canSelectMany: false, title, openLabel: "Use this program" });
  return picked?.[0]?.fsPath;
}

async function test(agent: Agent): Promise<void> {
  try {
    const command = agentCommand(agent);
    const { runCli } = await import("../ai/runCli");
    let out = "";
    const signal = AbortSignal.timeout(limit("ai.checkTimeoutSeconds") * 1000);
    await runCli(command, ["--version"], agentCwd(agent), "", (t) => (out += t), signal, agentEnv(agent));
    void vscode.window.showInformationMessage(`${agent.label} works: ${out.trim().split("\n")[0] || command}`);
  } catch (e) {
    const late = (e as Error).name === "AbortError";
    const seconds = limit("ai.checkTimeoutSeconds");
    fail(late ? new Error(`No answer after ${seconds} seconds (devtool.ai.checkTimeoutSeconds).`) : e);
  }
}

async function editArgs(key: string, current: unknown, title: string): Promise<boolean> {
  const list = Array.isArray(current) ? (current as string[]) : [];
  const text = await vscode.window.showInputBox({
    title,
    value: joinArgs(list),
    prompt: "Arguments added to every run. Use quotes around a value with spaces. Leave empty for none.",
    ignoreFocusOut: true
  });
  if (text === undefined) return false;
  await save(key, safeArgs(splitArgs(text), "Arguments"));
  return true;
}

async function editBuiltin(agent: Agent): Promise<void> {
  const cli = agent.cli;
  if (!cli) return;
  const found = findAgent(agent);
  const choice = await vscode.window.showQuickPick(
    [
      { label: "$(folder-opened) Locate the program...", id: "locate", description: found ? found.path : "not found" },
      { label: "$(terminal) Use the PATH", id: "clear", description: "Forget the saved location" },
      { label: "$(symbol-parameter) Extra arguments...", id: "args", description: "Added to every run" },
      { label: "$(beaker) Test", id: "test", description: "Run it with --version" },
      { label: "$(settings-gear) Open settings", id: "settings" }
    ],
    { title: agent.label, placeHolder: "What do you want to change?" }
  );
  if (!choice) return;
  if (choice.id === "locate") {
    const file = await browse(`Locate ${agent.label}`);
    if (file) await save(pathSetting(cli), file);
  } else if (choice.id === "clear") await save(pathSetting(cli), "");
  else if (choice.id === "args")
    await editArgs(`ai.${cli}Args`, config().get(`ai.${cli}Args`, []), `${agent.label}: extra arguments`);
  else if (choice.id === "test") await test(agent);
  else await vscode.commands.executeCommand("workbench.action.openSettings", `devtool.ai.${cli}`);
}

async function addCustom(): Promise<void> {
  const label = await vscode.window.showInputBox({
    title: "Add a chat agent (1 of 5)",
    prompt: "A name for the agent list",
    ignoreFocusOut: true
  });
  if (!label?.trim()) return;
  const taken = new Set(agents().map((a) => a.id));
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/^[^a-z]+/, "")
      .slice(0, 28) || "agent";
  let id = base;
  for (let n = 2; taken.has(id) || isBuiltin(id); n++) id = `${base}-${n}`;

  const typed = await vscode.window.showInputBox({
    title: "Add a chat agent (2 of 5)",
    prompt: "The command or the full path of the program. Leave empty to browse for it.",
    ignoreFocusOut: true
  });
  if (typed === undefined) return;
  const command = typed.trim() || (await browse("Choose the program"));
  if (!command) return;

  const prompt = await vscode.window.showQuickPick(
    [
      { label: "Through standard input", id: "stdin", description: "The program reads the request from stdin" },
      { label: "In a file", id: "file", description: "Put {promptFile} in the arguments" }
    ],
    {
      title: "Add a chat agent (3 of 5)",
      placeHolder: "How does the program receive the request?",
      ignoreFocusOut: true
    }
  );
  if (!prompt) return;

  const argsText = await vscode.window.showInputBox({
    title: "Add a chat agent (4 of 5)",
    prompt:
      prompt.id === "file"
        ? "Arguments, for example: --message-file {promptFile}"
        : "Arguments, if any. {workspace} is the open folder.",
    value: prompt.id === "file" ? "{promptFile}" : "",
    ignoreFocusOut: true
  });
  if (argsText === undefined) return;

  const output = await vscode.window.showQuickPick(
    [
      { label: "Plain text", id: "text", description: "Shown as the program prints it" },
      { label: "Claude Code stream-json", id: "claude", description: "Shows steps and files like Claude Code" },
      { label: "Codex JSON", id: "codex", description: "Shows steps and files like Codex" }
    ],
    { title: "Add a chat agent (5 of 5)", placeHolder: "What does the program print?", ignoreFocusOut: true }
  );
  if (!output) return;

  const entry: Partial<CustomAgent> = {
    id,
    label: label.trim(),
    command,
    args: splitArgs(argsText),
    prompt: prompt.id as PromptVia,
    output: output.id as OutputFormat
  };
  const next = [...(config().get<unknown[]>("ai.customAgents", []) ?? []), entry];
  const check = parseCustomAgents(next);
  if (check.problems.length) throw new Error(check.problems[check.problems.length - 1]);
  await save("ai.customAgents", next);
  void vscode.window.showInformationMessage(`${entry.label} is in the agent list.`);
}

async function editCustom(agent: Agent): Promise<void> {
  const choice = await vscode.window.showQuickPick(
    [
      { label: "$(beaker) Test", id: "test" },
      { label: "$(settings-gear) Edit in settings", id: "settings", description: "devtool.ai.customAgents" },
      { label: "$(trash) Remove", id: "remove" }
    ],
    { title: agent.label }
  );
  if (!choice) return;
  if (choice.id === "test") return test(agent);
  if (choice.id === "settings")
    return void (await vscode.commands.executeCommand("workbench.action.openSettings", "devtool.ai.customAgents"));
  const confirm = await vscode.window.showWarningMessage(
    `Remove the agent "${agent.label}"?`,
    { modal: true, detail: "Its command and arguments are deleted from your settings." },
    "Remove"
  );
  if (confirm !== "Remove") return;
  const list = config().get<{ id?: string }[]>("ai.customAgents", []);
  await save(
    "ai.customAgents",
    list.filter((a) => a?.id !== agent.id)
  );
}

export async function configureAgents(): Promise<void> {
  try {
    const { problems } = customAgents();
    const items = [
      ...agents().map((a) => {
        const found = findAgent(a);
        return {
          label: a.label,
          id: a.id,
          description: a.kind === "api" ? "uses an API key" : found ? found.path : "not found",
          detail: a.custom ? "Custom agent" : undefined
        };
      }),
      { label: "$(add) Add your own agent...", id: "+add", description: undefined, detail: undefined },
      { label: "$(key) Set an API key...", id: "+key", description: undefined, detail: undefined }
    ];
    const picked = await vscode.window.showQuickPick(items, {
      title: "Set up chat agents",
      placeHolder: problems.length
        ? `${problems.length} custom agent(s) are ignored: ${problems[0]}`
        : "Pick an agent to set up"
    });
    if (!picked) return;
    if (picked.id === "+add") return await addCustom();
    if (picked.id === "+key") return void (await vscode.commands.executeCommand("devtool.ai.setApiKey"));
    const agent = agentById(picked.id);
    if (agent.kind === "api")
      return void (await vscode.commands.executeCommand("workbench.action.openSettings", "devtool.ai.api"));
    await (agent.custom ? editCustom(agent) : editBuiltin(agent));
  } catch (e) {
    fail(e);
  }
}
