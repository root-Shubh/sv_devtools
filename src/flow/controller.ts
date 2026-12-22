// VS Code glue for Dev Flow and Secret Guard. Loaded lazily: nothing here runs until a flow command or view is used.
import { execFile } from "child_process";
import { randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { httpsBase } from "../mcp/validate";
import { GitHubClient, JiraClient } from "./clients";
import { GitLabClient } from "./gitlab";
import { buildFlowHtml, FLOW_COMMANDS, FlowCommand, renderFlowBody } from "./html";
import { Poller } from "./poller";
import {
  DEFAULT_GITLAB_URL,
  detectProvider,
  Provider,
  providerSetting,
  RepoRef,
  unmatchedRemote,
  WORDS
} from "./provider";
import {
  assertCanCommit,
  buildCommitMessage,
  buildPrBody,
  buildPrTitle,
  buildPushArgs,
  baseBranch,
  commitSubjectText,
  featureBranchName,
  isProtectedBranch,
  parseBranch
} from "./rules";
import { limit } from "../limits";
import { Allowlist, Finding, hasHigh, parseAllowlist, scanDiff, scanText, summarize } from "./secretScan";
import { gatherState, GitRun } from "./state";
import type { FlowViewModel } from "./types";

const TOKEN = (service: string) => `devtool.token.${service}`;
const cfg = () => vscode.workspace.getConfiguration("devtool");

class Cancelled extends Error {}

function repoRoot(): string {
  const active = vscode.window.activeTextEditor?.document.uri;
  const folder = (active && vscode.workspace.getWorkspaceFolder(active)) || vscode.workspace.workspaceFolders?.[0];
  if (!folder) throw new Error("Open a folder that is a git repository first.");
  return folder.uri.fsPath;
}

function gitIn(cwd: string): GitRun {
  return (args) =>
    new Promise((resolve, reject) => {
      execFile(
        "git",
        args,
        {
          cwd,
          timeout: limit("flow.gitTimeoutSeconds") * 1000,
          maxBuffer: 32_000_000,
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }
        },
        (err, out, errOut) => {
          if (!err) return resolve(out);
          const late = `git ${args[0]} took longer than ${limit("flow.gitTimeoutSeconds")} seconds (devtool.flow.gitTimeoutSeconds).`;
          reject(new Error(err.killed ? late : (errOut || err.message).trim().split("\n")[0]));
        }
      );
    });
}

const utcLabel = (d: Date) => `${d.toISOString().slice(11, 19)} UTC`;
const gitlabUrl = () => String(cfg().get("gitlab.url") ?? "").trim() || DEFAULT_GITLAB_URL;
const chosenProvider = () => providerSetting(cfg().get("flow.provider"));
const toLines = (items: string[]) => items.map((i) => `  ${i}`).join("\n");

class Flow {
  private view?: vscode.WebviewView;
  private model?: FlowViewModel;
  private poller?: Poller;
  private status?: vscode.StatusBarItem;
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("Dev Tool Secret Guard");
  private viewVisible = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    context.subscriptions.push(
      this.diagnostics,
      vscode.window.onDidChangeWindowState((s) => this.poller?.setFocused(s.focused)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("devtool.flow")) this.syncStatusBar();
        if (e.affectsConfiguration("devtool.gitlab.url") || e.affectsConfiguration("devtool.flow.provider"))
          void this.refresh();
      })
    );
  }

  // ---- clients ----

  private async github(): Promise<GitHubClient | undefined> {
    const token = await this.context.secrets.get(TOKEN("github"));
    return token ? new GitHubClient({ token }) : undefined;
  }

  private async jiraParts(): Promise<{ client?: JiraClient; configured: boolean; base: string }> {
    const url = String(cfg().get("jira.url") ?? "").trim();
    const email = String(cfg().get("jira.email") ?? "").trim();
    const token = await this.context.secrets.get(TOKEN("jira"));
    if (!url || !email || !token) return { configured: false, base: url };
    const base = httpsBase(url);
    return { client: new JiraClient({ baseUrl: base, email, token }), configured: true, base };
  }

  private async needJira(): Promise<{ jira: JiraClient; base: string }> {
    const p = await this.jiraParts();
    if (!p.client)
      throw new Error(
        'Set devtool.jira.url, devtool.jira.email and save a Jira token ("Dev Tool: Set Service Token").'
      );
    return { jira: p.client, base: p.base };
  }

  private async gitlab(): Promise<GitLabClient | undefined> {
    const token = await this.context.secrets.get(TOKEN("gitlab"));
    return token ? new GitLabClient({ token, baseUrl: httpsBase(gitlabUrl()) }) : undefined;
  }

  /** The repository behind origin and the client for it, for actions that need both. */
  private async needForge(
    git: GitRun
  ): Promise<{ provider: Provider; repo: RepoRef; client: GitHubClient | GitLabClient }> {
    const setting = chosenProvider();
    const remote = (await git(["remote", "get-url", "origin"])).trim();
    const { provider, repo } = detectProvider(setting, remote, gitlabUrl());
    if (!repo) throw new Error(unmatchedRemote(setting, gitlabUrl()));
    const client = provider === "gitlab" ? await this.gitlab() : await this.github();
    if (!client) throw new Error(`Save a ${WORDS[provider].name} token first ("Dev Tool: Set Service Token").`);
    return { provider, repo, client };
  }

  private async setProvider(value: string): Promise<void> {
    await cfg().update("flow.provider", value, vscode.ConfigurationTarget.Workspace); // the settings watcher refreshes the view
  }

  // ---- state and view ----

  async gather(light = false): Promise<FlowViewModel> {
    const cwd = repoRoot();
    const jira = await this.jiraParts().catch(() => ({ client: undefined, configured: false, base: "" }));
    return gatherState({
      git: gitIn(cwd),
      github: await this.github(),
      // A bad server address must not take the GitHub view down with it.
      gitlab: await this.gitlab().catch(() => undefined),
      provider: chosenProvider(),
      gitlabUrl: gitlabUrl(),
      jira: jira.client,
      jiraConfigured: jira.configured,
      label: utcLabel(new Date()),
      light
    });
  }

  async refresh(): Promise<void> {
    if (!this.view) return;
    try {
      this.model = await this.gather();
    } catch (e) {
      this.model = {
        provider: chosenProvider() === "gitlab" ? "gitlab" : "github",
        providerSetting: chosenProvider(),
        repo: null,
        branch: "",
        protectedBranch: false,
        key: null,
        ticket: null,
        pr: null,
        aheadBehind: null,
        lastRun: null,
        chain: null,
        notes: [],
        errors: [e instanceof Error ? e.message : String(e)],
        updatedLabel: utcLabel(new Date())
      };
    }
    void this.view.webview.postMessage({ type: "body", html: renderFlowBody(this.model) });
  }

  attachView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [] };
    view.webview.html = buildFlowHtml({ nonce: randomBytes(16).toString("base64"), cspSource: view.webview.cspSource });
    this.viewVisible = view.visible;
    view.webview.onDidReceiveMessage((msg: { type?: string; cmd?: string }) => {
      if (msg.type === "ready") void this.refresh();
      else if (msg.type === "cmd" && FLOW_COMMANDS.includes(msg.cmd as FlowCommand))
        void this.dispatch(msg.cmd as FlowCommand);
    });
    view.onDidChangeVisibility(() => {
      this.viewVisible = view.visible;
      if (view.visible) void this.refresh();
      this.syncStatusBar();
    });
    view.onDidDispose(() => {
      this.view = undefined;
      this.viewVisible = false;
      this.syncStatusBar();
    });
    this.syncStatusBar();
  }

  async dispatch(cmd: FlowCommand): Promise<void> {
    try {
      switch (cmd) {
        case "refresh":
          return await this.refresh();
        case "newTicket":
          return await this.newTicketBranch();
        case "commit":
          return await this.commit();
        case "openPr":
          return await this.openPr();
        case "comment":
          return await this.commentPr();
        case "transition":
          return await this.transition();
        case "scan":
          return await this.scanStaged();
        case "setTokens":
          return void (await vscode.commands.executeCommand("devtool.tokens.set"));
        case "openSettings":
          return void (await vscode.commands.executeCommand("workbench.action.openSettings", "devtool.flow"));
        case "providerAuto":
          return await this.setProvider("auto");
        case "providerGitHub":
          return await this.setProvider("github");
        case "providerGitLab":
          return await this.setProvider("gitlab");
      }
    } catch (e) {
      if (e instanceof Cancelled || e instanceof vscode.CancellationError) return;
      void vscode.window.showErrorMessage(`Dev Flow: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // ---- status bar ----

  private syncStatusBar(): void {
    const wanted = Boolean(cfg().get("flow.statusBar")) || this.viewVisible;
    if (!wanted) {
      this.poller?.stop();
      this.poller = undefined;
      this.status?.dispose();
      this.status = undefined;
      return;
    }
    const seconds = Math.max(15, Number(cfg().get("flow.pollSeconds")) || 60);
    if (this.poller) return this.poller.setInterval(seconds * 1000);
    const status = (this.status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50));
    status.command = "devtool.flow.open";
    status.text = "$(git-pull-request) Dev Flow";
    status.show();
    this.poller = new Poller({
      intervalMs: seconds * 1000,
      clock: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
      run: async () => {
        const m = await this.gather(true);
        this.paintStatus(m);
        if (m.errors.length) throw new Error(m.errors[0]); // counts as a failure: backs off
      }
    });
    this.poller.setFocused(vscode.window.state.focused);
    this.poller.start();
  }

  private paintStatus(m: FlowViewModel): void {
    if (!this.status) return;
    const pr = m.pr;
    const words = WORDS[m.provider];
    const ci = pr ? pr.checksOverall : m.lastRun ? m.lastRun.conclusion : "none";
    const icon = { success: "$(check)", failure: "$(error)", pending: "$(sync~spin)", neutral: "$(dash)", none: "" }[
      ci
    ];
    this.status.text =
      `$(git-pull-request) ${m.key ?? m.branch ?? "Dev Flow"}${pr ? ` ${words.mark}${pr.number}` : ""} ${icon}`.trim();
    this.status.tooltip = `Dev Flow: ${m.branch}${pr ? `, ${words.short} ${words.mark}${pr.number} ${pr.state}` : `, no ${words.short}`}, ${words.ci} ${ci}`;
  }

  // ---- helpers ----

  private async confirm(title: string, lines: string[], action: string): Promise<void> {
    const pick = await vscode.window.showWarningMessage(title, { modal: true, detail: lines.join("\n") }, action);
    if (pick !== action) throw new Cancelled();
  }

  private async ask(title: string, value = "", prompt?: string): Promise<string> {
    const v = await vscode.window.showInputBox({ title, value, prompt, ignoreFocusOut: true });
    if (v === undefined || !v.trim()) throw new Cancelled();
    return v.trim();
  }

  private allowlist(root: string): Allowlist {
    const file = path.join(root, ".devtool", "secret-allow.json");
    try {
      return parseAllowlist(fs.readFileSync(file, "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT")
        void vscode.window.showWarningMessage(
          `Secret Guard: could not read .devtool/secret-allow.json (${e instanceof Error ? e.message : String(e)}).`
        );
      return { paths: [], rules: [], fingerprints: [] };
    }
  }

  private publish(root: string, findings: Finding[]): void {
    this.diagnostics.clear();
    const byFile = new Map<string, vscode.Diagnostic[]>();
    for (const f of findings) {
      if (!f.file) continue;
      const range = new vscode.Range(f.line - 1, f.column - 1, f.line - 1, f.column - 1 + f.length);
      const sev =
        f.severity === "high"
          ? vscode.DiagnosticSeverity.Error
          : f.severity === "medium"
            ? vscode.DiagnosticSeverity.Warning
            : vscode.DiagnosticSeverity.Information;
      const d = new vscode.Diagnostic(range, f.message, sev);
      d.source = "Dev Tool Secret Guard";
      d.code = f.rule;
      byFile.set(f.file, [...(byFile.get(f.file) ?? []), d]);
    }
    for (const [file, list] of byFile) this.diagnostics.set(vscode.Uri.file(path.join(root, file)), list);
  }

  /** Blocks on high-severity findings unless the user explicitly overrides. */
  private async gate(what: string, findings: Finding[], override: string): Promise<void> {
    if (!hasHigh(findings)) return;
    const high = findings.filter((f) => f.severity === "high");
    const shown = high.slice(0, 6).map((f) => `${f.file || what}:${f.line}  ${f.label} ${f.masked}`);
    await this.confirm(
      `Secret Guard found ${high.length} high-severity finding${high.length === 1 ? "" : "s"} in ${what}`,
      [
        ...shown,
        high.length > 6 ? `...and ${high.length - 6} more` : "",
        "",
        "Secrets are masked here. Remove them, or override only if they are false positives."
      ].filter((l) => l !== ""),
      override
    );
  }

  // ---- actions ----

  async scanStaged(): Promise<void> {
    const root = repoRoot();
    const diff = await gitIn(root)(["diff", "--cached", "-U0", "--no-color"]);
    const findings = scanDiff(diff, this.allowlist(root));
    this.publish(root, findings);
    if (findings.length) {
      void vscode.window.showWarningMessage(
        `Secret Guard: ${findings.length} finding(s) in staged changes (${summarize(findings)}). See the Problems panel.`
      );
      void vscode.commands.executeCommand("workbench.actions.view.problems");
    } else void vscode.window.showInformationMessage("Secret Guard: no findings in staged changes.");
  }

  async scanTree(): Promise<void> {
    const root = repoRoot();
    const allow = this.allowlist(root);
    const files = (await gitIn(root)(["ls-files", "-z"])).split("\0").filter(Boolean).slice(0, 5000);
    const findings = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: "Secret Guard: scanning working tree" },
      async () => {
        const out: Finding[] = [];
        for (const rel of files) {
          try {
            const full = path.join(root, rel);
            if (fs.statSync(full).size > 1_000_000) continue;
            const text = fs.readFileSync(full, "utf8");
            if (text.includes("\0")) continue;
            out.push(...scanText(text, { file: rel.replace(/\\/g, "/"), allow }));
          } catch {
            /* unreadable or deleted: skip */
          }
        }
        return out;
      }
    );
    this.publish(root, findings);
    void vscode.window.showInformationMessage(
      `Secret Guard: ${findings.length} finding(s) in ${files.length} files (${summarize(findings)}).`
    );
  }

  async commit(): Promise<void> {
    const root = repoRoot();
    const git = gitIn(root);
    const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    assertCanCommit(branch);
    const key =
      parseBranch(branch)?.key ??
      (await this.ask("Jira key for this commit", "", "The branch name has no key. Example: SVDEV-12"));
    const staged = (await git(["diff", "--cached", "--name-only"])).split("\n").filter(Boolean);
    if (!staged.length) throw new Error("Nothing is staged. Stage the files you want to commit first.");
    const summary = await this.ask(`Commit summary for ${key}`);
    const message = buildCommitMessage({ key, summary, coAuthor: String(cfg().get("flow.coAuthor") ?? "") });
    const findings = [
      ...scanDiff(await git(["diff", "--cached", "-U0", "--no-color"]), this.allowlist(root)),
      ...scanText(message, { file: "" })
    ];
    this.publish(root, findings);
    await this.gate("the staged changes or message", findings, "Commit anyway");
    await this.confirm(
      `Commit ${staged.length} staged file${staged.length === 1 ? "" : "s"} on ${branch}?`,
      [
        message,
        "",
        "Files:",
        toLines(staged.slice(0, 15)),
        staged.length > 15 ? `  ...and ${staged.length - 15} more` : ""
      ].filter((l, i) => l !== "" || i === 2),
      "Commit"
    );
    await git(["commit", "-m", message]);
    void vscode.window.showInformationMessage(`Committed: ${message.split("\n")[0]}`);
    await this.refresh();
  }

  async openPr(): Promise<void> {
    const root = repoRoot();
    const git = gitIn(root);
    const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    if (!branch || branch === "HEAD" || isProtectedBranch(branch))
      throw new Error(`Open pull or merge requests from a feature branch, not "${branch}".`);
    const { provider, repo, client } = await this.needForge(git);
    const words = WORDS[provider];
    const key =
      parseBranch(branch)?.key ?? (await this.ask(`Jira key for this ${words.request}`, "", "Example: SVDEV-12"));
    const commits = (await git(["log", `origin/${baseBranch()}..HEAD`, "--format=%s"]).catch(() => ""))
      .split("\n")
      .filter(Boolean);
    const summary = await this.ask(
      `${words.Request} summary for ${key}`,
      commits.length ? commitSubjectText(commits[commits.length - 1]) : ""
    );
    const tested = await vscode.window.showInputBox({
      title: "How was this tested?",
      ignoreFocusOut: true,
      prompt: `Shown in the ${words.short} body. Leave empty to fill it in on ${words.name}.`
    });
    if (tested === undefined) throw new Cancelled();
    const jiraUrl = String(cfg().get("jira.url") ?? "");
    const title = buildPrTitle(key, summary);
    const body = buildPrBody({
      key,
      commits: [...commits].reverse(),
      tested,
      jiraUrl: /^https:\/\//.test(jiraUrl) ? jiraUrl : undefined,
      footer: String(cfg().get("flow.prFooter") ?? "")
    });
    const pushArgs = buildPushArgs(branch);
    await this.gate(`the ${words.request} text`, scanText(`${title}\n${body}`, { file: "" }), "Open anyway");
    await this.confirm(
      `Open ${words.request} into ${baseBranch()}?`,
      [
        `1. git ${pushArgs.join(" ")}`,
        `2. Open a ${words.request} ${branch} -> ${baseBranch()} on ${words.name}: ${repo.owner}/${repo.name}`,
        "",
        `Title: ${title}`,
        "",
        body
      ],
      `Push and open ${words.short}`
    );
    await git(pushArgs);
    const pr = await client.createPr(repo.owner, repo.name, { title, body, head: branch });
    const pick = await vscode.window.showInformationMessage(
      `Opened ${words.request} ${words.mark}${pr.number}.`,
      `Open on ${words.name}`,
      "Comment on Jira"
    );
    if (pick === `Open on ${words.name}`) void vscode.env.openExternal(vscode.Uri.parse(pr.url));
    if (pick === "Comment on Jira") await this.commentPr();
    await this.refresh();
  }

  private async currentPr(): Promise<{ key: string; url: string; number: number; provider: Provider }> {
    const git = gitIn(repoRoot());
    const branch = (await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    const key = parseBranch(branch)?.key;
    if (!key) throw new Error("The branch name has no Jira key.");
    const { provider, repo, client } = await this.needForge(git);
    const pr = await client.findPr(repo.owner, repo.name, branch);
    if (!pr) throw new Error(`This branch has no ${WORDS[provider].request} yet.`);
    return { key, url: pr.url, number: pr.number, provider };
  }

  async commentPr(): Promise<void> {
    const { jira } = await this.needJira();
    const pr = await this.currentPr();
    const text = `${WORDS[pr.provider].Request} ${WORDS[pr.provider].mark}${pr.number}:`;
    await this.confirm(`Comment on ${pr.key}?`, [`${text} ${pr.url}`], "Add comment");
    await jira.comment(pr.key, text, pr.url);
    void vscode.window.showInformationMessage(`Commented on ${pr.key}.`);
  }

  async transition(): Promise<void> {
    const { jira } = await this.needJira();
    const branch = (await gitIn(repoRoot())(["rev-parse", "--abbrev-ref", "HEAD"])).trim();
    const key = parseBranch(branch)?.key ?? (await this.ask("Jira key to transition", "", "Example: SVDEV-12"));
    const list = await jira.getTransitions(key); // read from Jira: ids differ per project, never hardcoded
    if (!list.length) throw new Error(`${key} has no available transitions.`);
    const pick = await vscode.window.showQuickPick(
      list.map((t) => ({ label: t.name, description: `-> ${t.to}`, id: t.id })),
      { title: `Transition ${key}` }
    );
    if (!pick) throw new Cancelled();
    await this.confirm(
      `Move ${key}?`,
      [`Apply transition "${pick.label}" (to ${pick.description.replace("-> ", "")}).`],
      "Transition"
    );
    await jira.transition(key, pick.id);
    void vscode.window.showInformationMessage(`${key}: ${pick.label}.`);
    await this.refresh();
  }

  async newTicketBranch(): Promise<void> {
    const root = repoRoot();
    const git = gitIn(root);
    const { jira } = await this.needJira();
    const current = parseBranch((await git(["rev-parse", "--abbrev-ref", "HEAD"])).trim());
    const type = await vscode.window.showQuickPick(["Story", "Bug", "Task"], { title: "Issue type" });
    if (!type) throw new Cancelled();
    const summary = await this.ask(`New ${type} summary`);
    const project = (
      await this.ask(
        "Jira project key",
        String(cfg().get("flow.projectKey") || current?.project || ""),
        "Example: SVDEV"
      )
    ).toUpperCase();
    if (!/^[A-Z][A-Z0-9]{1,9}$/.test(project)) throw new Error("Invalid project key.");
    const dirty = (await git(["status", "--porcelain"])).trim().length > 0;
    await this.confirm(
      `Create ${type} in ${project} and start a branch?`,
      [
        `1. Create Jira ${type} in ${project}: "${summary}"`,
        `2. git fetch origin ${baseBranch()}`,
        `3. git switch -c ${featureBranchName(`${project}-1`).replace(/1$/, "<new number>")} --no-track origin/${baseBranch()}`,
        dirty ? "" : "",
        dirty ? "Warning: you have uncommitted changes; they will come along to the new branch." : ""
      ].filter(Boolean),
      "Create"
    );
    const key = await jira.createIssue(project, type, summary);
    const branch = featureBranchName(key);
    try {
      await git(["fetch", "origin", baseBranch()]);
      await git(["switch", "-c", branch, "--no-track", `origin/${baseBranch()}`]);
    } catch (e) {
      throw new Error(
        `${key} was created in Jira, but the branch failed: ${e instanceof Error ? e.message : String(e)}`
      );
    }
    void vscode.window.showInformationMessage(`Created ${key} and switched to ${branch}.`);
    await this.refresh();
  }
}

let flow: Flow | undefined;
export const get = (context: vscode.ExtensionContext): Flow => (flow ??= new Flow(context));

export function attachView(context: vscode.ExtensionContext, view: vscode.WebviewView): void {
  get(context).attachView(view);
}

export async function run(context: vscode.ExtensionContext, name: string): Promise<void> {
  const f = get(context);
  const wrap = async (fn: () => Promise<void>) => {
    try {
      await fn();
    } catch (e) {
      if (e instanceof Cancelled || e instanceof vscode.CancellationError) return;
      void vscode.window.showErrorMessage(`Dev Flow: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  switch (name) {
    case "open":
      return void (await vscode.commands.executeCommand("devtool.flow.focus"));
    case "newTicketBranch":
      return wrap(() => f.newTicketBranch());
    case "commit":
      return wrap(() => f.commit());
    case "openPr":
      return wrap(() => f.openPr());
    case "scanStaged":
      return wrap(() => f.scanStaged());
    case "scanTree":
      return wrap(() => f.scanTree());
  }
}

export function syncStatusBar(context: vscode.ExtensionContext): void {
  void get(context);
  // Constructing the controller subscribes to configuration; attach a no-view sync.
  (flow as unknown as { syncStatusBar(): void }).syncStatusBar();
}
