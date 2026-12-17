# Dev Tool

A lightweight developer toolbox for VS Code. Everyday utilities (diff, regex, JSON, encoding, generators and developer references) are a click or a keystroke away, without leaving the editor.

- **Fast:** tools load when you use them. Activation only registers the sidebar and commands.
- **AI workbench:** chat with Claude Code, Codex, Copilot or an API model, and fix terminal errors in one click.
- **Local tools:** the toolbox runs on your machine. No telemetry.
- **Native:** uses VS Code's diff editor, quick picks, input boxes, theme colours and Markdown preview.
- **Safe:** output opens in a new document. Your source changes only when you click **Replace source**.

## Documentation

| Document | For |
|---|---|
| [User guide](docs/user-guide.md) | Using every tool, shortcuts and menus |
| [Developer guide](docs/developer-guide.md) | Architecture, adding a tool, testing, CI and packaging |
| [Contributing](docs/contributing.md) | Branches, commits, pull requests and Jira |
| [Changelog](CHANGELOG.md) | Release notes |

## Quick start

1. Open the **Dev Tool** icon in the Activity Bar (left edge).
2. Pick a category, or press **Ctrl+Alt+D** (Cmd+Alt+D on macOS) to search.
3. Select text and right-click for quick actions, or run a tool and paste your input.

Shortcuts: **Ctrl+Alt+R** Regex Playground, **Ctrl+Alt+J** JSON, **Ctrl+Alt+T** Text Diff.

## Tools at a glance

| Category | Tools |
|---|---|
| Text & Diff | Text diff, quick diff, text utilities |
| Regex | Regex playground, regex library |
| JSON & Data | Formatter and validator, comparator, JSON to TypeScript, JSON utilities |
| Encoding & Conversion | Base64, URL encoding, encoding and conversion, timestamps |
| Generators | UUID v4, hashes, generators (random strings, passwords, Lorem Ipsum, sample JSON, SQL INSERT) |
| Developer Utilities | JWT decoder, developer utilities (cron, permissions, colours, SQL), references (XML, Markdown preview, escape visualiser, HTTP status, MIME types) |

See the [user guide](docs/user-guide.md) for what each tool does.

## Install

Build the package and install it:

```bash
npm install
npm run package          # creates sv-devtools-<version>.vsix
```

Then in VS Code run **Extensions: Install from VSIX...** and pick the file, or from a terminal:

```bash
code --install-extension sv-devtools-1.0.0.vsix
```

The extension is not published to the Visual Studio Marketplace yet.

## AI workbench

Needs VS Code 1.93 or later, and at least one of the `claude`, `codex` or `copilot` CLIs, or an API key.

- **Toolbox:** the older tools now share one searchable panel (**Ctrl+Alt+W**). Text diff and Quick Diff still use VS Code's diff editor.
- **Activity view:** a live step timeline and a map of files read and edited (Claude Code and Codex; Copilot and API models show text only).
- **Pop out:** opens the chat in its own window.
- **Modes:** *Read only* changes nothing. *Auto edit* lets a CLI agent change project files without asking; reference folders are left out in this mode.
- **Chat:** answers in either mode. Attach the latest terminal output, Problems, your selection or the Git diff.
- **Terminal Issues:** errors and warnings from commands run in terminals with shell integration.
- **Fix with agent:** **Ctrl+Alt+F** (Cmd+Alt+F) opens your CLI in a terminal with the failing output. The CLI applies its own approval prompts.
- **Agent terminal:** the **Terminal** button opens the CLI's own interactive session, with the shared tools attached. It is a separate conversation from the chat.
- **Shared tools:** every CLI agent gets your saved SSH hosts and databases, GitHub and GitLab code lookup, and Jira. Add them in the **Connections** view. SSH needs key or agent login; databases need `psql`, `mysql` or `sqlite3` installed.
- **Code index:** agents can search symbols, text and import links across your project and reference folders. **Dev Tool: Open Code Map** shows the links. Imports are resolved for relative JavaScript, TypeScript and Python paths; other languages get symbols and text search.
- **Full access:** runs everything without prompts, after a confirmation once per session.
- **Reference folders:** `devtool.ai.referenceFolders` lists code outside the project the agent may read.

Terminal text is highlighted in the Terminal Issues view and the *Dev Tool Terminal* output channel, not inside the terminal itself.

## Privacy

Nothing is sent until you press **Send**, **Fix in terminal** or use Fix with agent. The toolbox itself makes no network requests. See [PRIVACY.md](PRIVACY.md).

## Notes and limits

- **JWT:** decoding shows the header and payload only. The signature is **not** verified, so do not trust claims on their own.
- **Regex:** matching always uses the JavaScript engine. Python and Java notes are warnings about known differences, not a different matcher.
- **SQL formatter:** a layout helper for simple statements, not a full SQL parser.
- **Diff ignore options:** whitespace and case options apply to the summary and copy actions. The diff view itself follows VS Code's own diff settings.
- **Large input:** the diff tool refuses more than 5,000 lines per side. The regex tool shows the first 1,000 matches.

## Development

```bash
npm install
npm run compile
npm test
```

See the [developer guide](docs/developer-guide.md) for the project layout and how to add a tool.

## License

All rights reserved. See [LICENSE](LICENSE) for the terms of use.
