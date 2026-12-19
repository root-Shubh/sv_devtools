# Privacy

Dev Tool is built to keep your data on your computer.

## The toolbox

The diff, regex, JSON, encoding, generator and reference tools run on your machine and make no network requests. Files are read only when you ask; files over 5 MB and binary files are refused.

## Smart detection and the clipboard

Smart detection, Magic decode and recipes run on your machine and make no network requests. Dev Tool reads the clipboard only in two cases: when you run *Dev Tool: Smart Paste (Detect Clipboard)*, or *Run Recipe on Selection or Clipboard* with no selection, and when you turn on `devtool.magic.watchClipboard`, which is off by default. With that setting on, the clipboard is read each time you switch to the open Toolbox, and only a short description of what it looks like is shown; the text is used only if you press *Use clipboard*. Saved recipes are kept in VS Code's global state on your machine and contain tool names and options, not your input text.

## The AI workbench

- **When data leaves your machine:** only when you press Send or Fix in terminal, or run *Fix Terminal Problem with Agent*. Your message and the attachments you chose go to the agent you picked (a coding CLI or an API endpoint), under that provider's terms. A CLI agent can also read files in your project and reference folders.
- **Auto edit mode:** off unless you select it for a message. The CLI may then change project files without asking.
- **Shared tools:** a server on 127.0.0.1, protected by a per-session token, lets CLI agents use your saved connections. It contacts your SSH hosts, databases, GitHub, GitLab and Jira only when an agent calls a tool. Passwords and service tokens are not handed to the agent. The local token is written to a config file in the extension's storage.
- **Code index:** built in memory from your project and reference folders when an agent or the Code Map asks. Likely secret files are skipped and results are masked before an agent sees them.
- **Full access mode:** off until you select and confirm it. The CLI then runs commands, including on saved servers, without asking.
- **Terminal watcher:** on by default (`devtool.terminal.watch`). It keeps the last 20 commands in memory and writes error and warning lines to the *Dev Tool Terminal* log, which VS Code saves in its log folder.
- **Secret masking:** common keys, tokens and passwords are masked in captured and attached text. This is best effort. It does not cover what you type in the chat box or files a CLI reads itself.
- **Fix context file:** the latest one is kept in the extension's storage folder until the next fix.
- **API keys:** kept in VS Code secret storage.
- **No telemetry.**

## Dev Flow and Secret Guard

- **Network:** Dev Flow talks to GitHub (`api.github.com`) and your Jira site only when you open the Dev Flow view, press a flow action, or have enabled the status bar (`devtool.flow.statusBar`, off by default; it then polls every `devtool.flow.pollSeconds`, paused when the window is unfocused). It uses the GitHub and Jira tokens already in VS Code secret storage and sends them only to those services.
- **Git:** it runs `git` in your workspace (status, diff, log, fetch). Push happens only when you confirm *Open PR*, and never for protected branches.
- **Secret Guard** scans locally. It makes no network request, never prints a full secret (findings are masked) and stores nothing except the optional `.devtool/secret-allow.json` that you create.
- **No telemetry.**

## What is not covered

- VS Code itself, and its extensions, have their own privacy terms. Dev Tool does not change them.
- If you paste data into a tool, that data is still in your clipboard, editor history and any screenshots you take. Clear those as you normally would.

## Changes

Any new way of collecting or sending data will be announced in the changelog, and this file will be updated first.

## Contact

Questions about privacy: open an issue at https://github.com/root-Shubh/sv_devtools/issues
