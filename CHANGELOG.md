# Changelog

All notable changes to Dev Tool are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [2.1.0] - 2026-12-20
### Added
- Color and Data Lab in the Toolbox: a **Color tool** (conversions, WCAG contrast with AA and AAA verdicts, tints and shades, colour-blindness simulation), a **Palette lab** (categorical, sequential and diverging checks, pairwise Delta E tables, suggest fix, exports to CSS, JSON, TypeScript, Android and Swift) and **Token contrast pairs**.
- Data converters between JSON, YAML, TOML, XML, CSV and NDJSON (no new dependencies), **JSON to types** for Go, Rust, Python, C#, Kotlin, Swift, Zod and JSON Schema, and a **Table viewer** with sorting, filtering, resizable columns, column statistics and copy as CSV, JSON or Markdown.
- Toolbox command bar: **Ctrl+K** (or **/**) opens a fuzzy search over every tool, with favourites and recent tools that are remembered between sessions.
- Purpose-built Toolbox views: JSON tree with raw switch and error location, JWT cards with an expiry chip (the signature is never reported as verified), side-by-side text diff, JSON compare table, timestamp with relative time and time zones, and copy chips for hashes, Base64 and URL tools.
- Toolbox status bar with run time and input and output sizes. Options for JSON indent and for ignoring whitespace or case in the diff.
- Dev Flow view: the branch's Jira ticket, pull request with per-job checks, mergeable and review state, ahead/behind of develop, last CI result and the develop > qa > staging > release > master promotion chain. One-click actions (New ticket + branch, Commit with convention, Open PR, Comment PR link on Jira, Transition ticket) each confirm exactly what they will do. Pushing to protected branches is refused in code. Optional status bar item (`devtool.flow.statusBar`).
- Secret Guard: scans staged changes (or the whole working tree) for keys, tokens, passwords, connection strings and low-severity PII, shows masked findings in the Problems panel, and blocks Commit with convention and Open PR on high-severity findings unless you override. Allow with `devtool:allow-secret` or `.devtool/secret-allow.json`.

- Toolbox Magic: smart detection of pasted text (JSON, JWT, Base64 and base64url, URL encoding, query strings, hex, Unix time, ISO dates, UUID and ULID, cron, colours, SQL, XML, CSV, YAML, cURL, semver, IP and CIDR, email lists, regex), shown as *Detected* rows in the command bar and as a suggestion strip when you paste.
- Magic decode tool: peels up to five layers of encoding and explains each step, for example *Base64 decode > URL decode > JSON*.
- *Dev Tool: Smart Paste (Detect Clipboard)* (Ctrl+Alt+M) and the opt-in setting `devtool.magic.watchClipboard` (off by default). The clipboard is read only on that command or when the setting is on.
- Recipes: chain Toolbox tools in a recipe builder with reordering, enable and disable, per-step output and a failing step highlighted. Save, rename, delete, export and import recipes, five built-in recipes, and *Dev Tool: Run Recipe on Selection or Clipboard*.
- New Toolbox tools: JWT payload, Query string to JSON, Epoch to ISO date, UUID and ULID inspector, Colour converter, YAML to JSON, cURL command reader, Semantic version, IP address and CIDR, Email list cleaner.
- **API Client:** an offline-first HTTP client inside VS Code. Request editor (method, URL, query, headers, body as raw, JSON, form, multipart or file, Bearer, Basic and API-key auth), environments with `{{variables}}` and secret variables kept in VS Code secret storage, send with timeout, cancel, redirect and TLS settings and a 5 MB response cap, and a response viewer with status chip, JSON tree, headers, cookies and a timing breakdown.
- API Client: paste a cURL command to fill the editor, copy a request as cURL, fetch, axios, Python requests, PowerShell or C#, collections and a 50-entry history without credentials, collection import and export as JSON, and `.http` / `.rest` files with a *Send Request* CodeLens. Commands: *API Client - New Request*, *Send Request in This File*, *Import cURL from Clipboard*.
- API Client safety: nothing is sent until you press Send, requests to link-local and cloud metadata addresses are blocked unless `devtool.http.allowMetadataAddresses` is on, secrets sent over plain http ask first, and credentials do not follow a redirect to another origin.

### Changed
- Toolbox redesigned: new tool list, hairline borders, an accent colour, tabular numbers, and subtle motion that stops when reduce motion is on. It follows dark, light and high-contrast themes.

## [2.0.0] - 2026-12-17

### Added
- Chat view for Claude Code, Codex CLI, Copilot CLI or an API model, with terminal, Problems, selection and Git diff attachments.
- Terminal Issues view, log channel, status bar count and *Fix with agent* (Ctrl+Alt+F).
- Reference folders outside the project.
- Code index shared with agents, and the Code Map view.
- Connections view, service tokens, shared MCP tools for CLI agents, agent terminal and Full access mode.
- Live activity timeline and file map, Auto edit mode, and chat in its own window.

### Changed
- Requires VS Code 1.93 or later. Disabled in untrusted workspaces.
- Workbench rebuilt as the Toolbox: searchable tool list, two-input compare and regex, generators. Sidebar tools open it.

### Documentation
- Documentation rewritten: README reorganised, new user guide (every tool, shortcuts, menus, limits), developer guide (architecture, adding a tool, testing, CI, packaging) and contributing guide (branch flow, commits, pull requests, Jira).

### Licence
- Licence changed from MIT to all rights reserved with terms of use. Versions already released under MIT remain MIT for the copies people already have.

## [1.0.0] - 2026-11-14

First public version. Everything below is available from the Dev Tool sidebar, the Command Palette, keyboard shortcuts, the editor right-click menu, the Explorer right-click menu and the Workbench panel.

### Added
- Sidebar with icons per category and tool, counts, favourites and recently used tools, and a welcome message
- Text & Diff: side-by-side diff, quick diff (selection vs clipboard, two selections, two files), text utilities
- Regex playground with live matches, groups, flags, replace preview, copy regex, engine notes and a regex library
- JSON: formatter and validator, comparator, JSON to TypeScript, JSON/CSV, JSONPath, escapes
- Encoding: Base64, URL, HTML entities, Unicode, hex, binary, string escapes, timestamps
- Generators: UUID v4, ULID, hashes (MD5, SHA-1, SHA-256, SHA-512), random strings, passwords, Lorem Ipsum, sample JSON, SQL INSERT
- Developer tools: JWT decoder with optional HMAC signature check (secret never stored), cron helper, Unix permissions, colour converter, SQL formatter, XML, Markdown preview, escape visualiser, HTTP status and MIME references
- Java, C# and Python string literals from the selection
- Workbench panel (Ctrl+Alt+W): input and output side by side, live output, swap, copy, replace selection
- Right-click menus: grouped Dev Tool submenu on selections; file actions in the Explorer (hash, Base64, line/word/character count, JSON validate and format, image to data URI)
- Command Palette commands: show tools view, refresh, clear favourites and recent tools, reload window, show version
- Keyboard shortcuts: Ctrl+Alt+D search, Ctrl+Alt+R regex, Ctrl+Alt+J JSON, Ctrl+Alt+T text diff, Ctrl+Alt+W workbench (Cmd on macOS)

### Changed
- Activation is lazy: tool code loads on first use, so opening VS Code stays fast
- The extension ships as one bundled file (esbuild)
- Documentation rewritten: README, user guide, developer guide, contributing guide, privacy statement

### Fixed
- Empty input gives a clear message in every JSON and SQL tool instead of a raw parser error
- Regex portability warnings now appear for Python and Java
- Regex placeholder and warning text show the correct backslashes
- Clicking a tool opens it instead of showing a placeholder message

### Privacy and security
- No network requests, no telemetry, no account. Only favourites and recent tools are stored, locally.
- File actions only read files, refuse files over 5 MB and refuse binary files.
- JWT signature checks use a secret typed for that one check, which is never saved.

## [0.1.0] - 2026-11-14

First release.

### Added
- Activity Bar container with categorised tool list, search (Ctrl+Alt+D) and favourites / recently used
- Text & Diff: side-by-side diff, swap, clear, summary and copy differences, quick diff (selection vs clipboard, two selections, two files), text utilities
- Regex Playground: live highlighting, groups, flags, replace preview, copy regex, engine notes for Python and Java, regex library
- JSON: formatter and validator, comparator, JSON to TypeScript, JSON/CSV, JSONPath, escape/unescape
- Encoding: Base64, URL encoding, HTML entities, Unicode, hex, binary, string escape, timestamps
- Generators: UUID v4, hashes (MD5, SHA-1, SHA-256, SHA-512), random strings, passwords, Lorem Ipsum, sample JSON, SQL INSERT
- Developer utilities: JWT decoder (signature not verified), cron helper, Unix permissions, colour converter, SQL formatter, XML formatter, Markdown preview, escape visualiser, HTTP status and MIME references
- Editor right-click actions on a selection; output is replaced only on explicit click
