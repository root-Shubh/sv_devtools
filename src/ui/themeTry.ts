// The Color tool's "Try as theme" and "Reset theme" on real VS Code settings (user level).

import * as vscode from "vscode";
import { Backup, THEME_SETTINGS, ThemeTrial } from "../lab/themeTrial";
import { Mode, generateTheme } from "../lab/themeGen";

const BACKUP_KEY = "devtool.themeTrial.backup";
let trial: ThemeTrial | undefined;

function trialFor(memento: vscode.Memento): ThemeTrial {
  trial ??= new ThemeTrial({
    read: (key) => vscode.workspace.getConfiguration().inspect(key)?.globalValue,
    write: (key, value) => vscode.workspace.getConfiguration().update(key, value, vscode.ConfigurationTarget.Global),
    getBackup: () => memento.get<Backup>(BACKUP_KEY),
    setBackup: (backup) => memento.update(BACKUP_KEY, backup)
  });
  return trial;
}

// Workspace settings win over user settings, so say why the window may not change.
function workspaceNote(): string {
  const config = vscode.workspace.getConfiguration();
  const overridden = THEME_SETTINGS.some((key) => {
    const found = config.inspect(key);
    return found?.workspaceValue !== undefined || found?.workspaceFolderValue !== undefined;
  });
  return overridden ? " This workspace has its own colour settings, which win over these." : "";
}

export async function tryTheme(
  memento: vscode.Memento,
  colour: string,
  mode: string
): Promise<{ message: string; error: boolean }> {
  try {
    const theme = generateTheme(colour, (mode === "light" ? "light" : "dark") satisfies Mode);
    await trialFor(memento).apply(theme);
    return {
      message: `Trying a ${theme.mode} theme from ${theme.base}. Reset theme brings yours back.` + workspaceNote(),
      error: false
    };
  } catch (error) {
    return { message: error instanceof Error ? error.message : String(error), error: true };
  }
}

export async function resetTheme(memento: vscode.Memento): Promise<{ message: string; error: boolean }> {
  try {
    const done = await trialFor(memento).reset();
    return {
      message: done ? "Your theme and colours are back." : "No theme is being tried, so there is nothing to reset.",
      error: false
    };
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    return { message: `Could not reset the theme: ${why} Your backup is kept; try again.`, error: true };
  }
}
