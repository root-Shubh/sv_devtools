# Privacy

Dev Tool is built to keep your data on your computer.

## The toolbox

The diff, regex, JSON, encoding, colour, data, generator and reference tools run on your machine and make no network requests. The API Client, Dev Flow and the AI workbench are described separately below. Files are read only when you ask; files over 5 MB and binary files are refused.

## Smart detection and the clipboard

Smart detection, Magic decode and recipes run on your machine and make no network requests. Dev Tool reads the clipboard only in two cases: when you run *Dev Tool: Smart Paste (Detect Clipboard)*, or *Run Recipe on Selection or Clipboard* with no selection, and when you turn on `devtool.magic.watchClipboard`, which is off by default. With that setting on, the clipboard is read each time you switch to the open Toolbox, and only a short description of what it looks like is shown; the text is used only if you press *Use clipboard*. Saved recipes are kept in VS Code's global state on your machine and contain tool names and options, not your input text.

## The AI workbench

- **When data leaves your machine:** only when you press Send or Fix in terminal, or run *Fix Terminal Problem with Agent*. Your message and the attachments you chose go to the agent you picked (a coding CLI or an API endpoint), under that provider's terms. A CLI agent can also read files in your project and reference folders.
- **Past Claude Code sessions:** when you open **History**, after a restart to show the conversation being continued, and when you come back to the chat from that conversation's terminal, Dev Tool reads the session files Claude Code keeps in its folder (`~/.claude/projects` unless you chose another). It only reads them: nothing is changed, copied or kept on disk, and what was read is held in memory until the window closes. Opening or searching sends nothing. When you send a message in an opened session, Claude Code continues it, so that session's earlier content goes to your Claude provider as it would in a terminal.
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

- **Network:** Dev Flow talks to GitHub (`api.github.com`) or GitLab (`devtool.gitlab.url`, default `https://gitlab.com`), and to your Jira site, only when you open the Dev Flow view, press a flow action, or have enabled the status bar (`devtool.flow.statusBar`, off by default; it then polls every `devtool.flow.pollSeconds`, paused when the window is unfocused). It uses the GitHub, GitLab and Jira tokens already in VS Code secret storage and sends each only to its own service. The GitLab token goes only to the server in `devtool.gitlab.url`, never to another host named by a repository.
- **Verbose chat:** when you turn **Verbose** on, the request and the agent's reply, with likely secrets masked, are also written to **Output > Dev Chat**, which VS Code keeps in its log files.
- **Git:** it runs `git` in your workspace (status, diff, log, fetch). Push happens only when you confirm *Open PR*, and never for protected branches.
- **Secret Guard** scans locally. It makes no network request, never prints a full secret (findings are masked) and stores nothing except the optional `.devtool/secret-allow.json` that you create.
## The API Client

- **When requests are sent:** only when you press Send or run *Send Request in This File*. Requests are made by the extension on your computer, straight to the address you entered. The panel itself cannot reach the network. No proxy, relay or Dev Tool server is involved.
- **What is stored:** collections and environments, in VS Code global storage or, if you choose `devtool.http.storage = workspace`, in `.devtool/http/collections.json` in your project. Literal credentials (Authorization, Cookie, X-API-Key, any header or parameter matching token, secret, key or password, and auth fields) are removed before anything is written. Use `{{variables}}` instead.
- **Secret variables:** values are kept in VS Code secret storage. They are not written to settings, collection files, exports or history.
- **History:** the last 50 requests (method, address, request shape, status, time, size) in VS Code global storage. Credentials are masked and response bodies are never kept. Clear it from the History tab.
- **Responses:** shown in the panel and kept in memory only. They are written to disk only when you use *Save response*. Bodies are untrusted: they are displayed as text and never executed.
- **Blocked by default:** link-local and cloud metadata addresses (169.254.169.254 and similar), including after DNS lookups and redirects. `devtool.http.allowMetadataAddresses` turns the block off.
- **TLS:** certificates are verified. Turning that off is per request and clearly marked.
- **No telemetry.**

## What is not covered

- VS Code itself, and its extensions, have their own privacy terms. Dev Tool does not change them.
- If you paste data into a tool, that data is still in your clipboard, editor history and any screenshots you take. Clear those as you normally would.

## Changes

Any new way of collecting or sending data will be announced in the changelog, and this file will be updated first.

## Contact

Questions about privacy: open an issue at https://github.com/root-Shubh/sv_devtools/issues
