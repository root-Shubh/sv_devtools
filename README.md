# Dev Tool

Everyday developer utilities, an API client, a secret scanner and an AI workbench, inside VS Code. No telemetry.

## Quick start

1. Open the **Dev Tool** icon in the Activity Bar.
2. Press **Ctrl+Alt+W** (Cmd+Alt+W on macOS) for the Toolbox, then **Ctrl+K** to find a tool.
3. Or select text in the editor, right-click and choose a Dev Tool action.

| Shortcut (macOS uses Cmd) | Opens |
|---|---|
| Ctrl+Alt+W | Toolbox |
| Ctrl+Alt+D | Search tools |
| Ctrl+Alt+M | Smart Paste: detect what is on the clipboard |
| Ctrl+Alt+R / J / T | Regex, JSON, Text Diff |
| Ctrl+Alt+F | Fix the latest terminal problem with an agent |

## What is in it

**Toolbox.** Diff, regex, JSON, encoding, hashes, UUIDs, timestamps and JWT decoding. Smart detection of pasted text, layered decoding and reusable recipes.

**Colour and data.** Contrast and colour-blindness checks, a palette lab, converters between JSON, YAML, TOML, XML, CSV and NDJSON, JSON to types, and a table viewer.

**API Client.** Requests with environments and secret variables, collections, cURL import, code generation and `.http` files.

**Secret Guard.** Scans staged changes or the whole working tree for keys, tokens and passwords, and shows masked findings in the Problems panel.

**Dev Flow.** Your branch, pull request, CI and Jira ticket in one view. It is built for one workflow: GitHub and Jira, feature branches named after the ticket, pull requests into `develop`.

**AI workbench.** Chat with Claude Code, Codex CLI, Copilot CLI or an API model, and fix terminal errors in one click.

See the [user guide](docs/user-guide.md) for every tool and setting.

## Requirements

- VS Code 1.93 or later, on a trusted local or remote workspace.
- The Toolbox, API Client and Secret Guard need nothing else (Secret Guard uses `git`).
- AI chat needs the `claude`, `codex` or `copilot` CLI, or an API key.
- Dev Flow needs a GitHub repository, a GitHub token and, for tickets, a Jira Cloud site.
- Database connections need `psql`, `mysql` or `sqlite3`.

## Privacy and safety

The Toolbox works offline. The API Client, Dev Flow and the AI features use the network only as described in [PRIVACY.md](PRIVACY.md). Tokens and API keys are kept in VS Code secret storage.

AI agents can change files or run commands in the *Auto edit* and *Full access* modes. Both are off until you choose them.

## Limits

- JWT decoding does not verify the signature.
- The SQL formatter is a layout helper, not a full parser.
- Secret masking and secret scanning are best effort.
- The diff tool accepts up to 5,000 lines per side.

## Support

Report problems at [GitHub issues](https://github.com/root-Shubh/sv_devtools/issues). Contributors: see the [developer guide](docs/developer-guide.md).

## License

All rights reserved. See [LICENSE](LICENSE) for the terms of use.
