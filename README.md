# Dev Tool

Everyday developer utilities, an API client, a secret scanner and an AI workbench, inside VS Code. No telemetry.

## Quick start

1. Open the **Dev Tool** icon in the Activity Bar.
2. Press **Ctrl+Alt+W** (Cmd+Alt+W on macOS) for the Toolbox, then **Ctrl+K** to find a tool.
3. Or select text in the editor, right-click and choose a Dev Tool action.

| Shortcut (macOS uses Cmd) | Opens                                         |
| ------------------------- | --------------------------------------------- |
| Ctrl+Alt+W                | Toolbox                                       |
| Ctrl+Alt+D                | Search tools                                  |
| Ctrl+Alt+M                | Smart Paste: detect what is on the clipboard  |
| Ctrl+Alt+R / J / T        | Regex, JSON, Text Diff                        |
| Ctrl+Alt+F                | Fix the latest terminal problem with an agent |

## What is in it

**Toolbox.** Diff, regex, JSON, encoding, hashes, UUIDs, timestamps and JWT decoding. Smart detection of pasted text, layered decoding and reusable recipes.

**Colour and data.** Contrast and colour-blindness checks, a palette lab, converters between JSON, YAML, TOML, XML, CSV and NDJSON, JSON to types, and a table viewer.

**API Client.** Requests with environments and secret variables, collections, cURL import, code generation and `.http` files.

**Secret Guard.** Scans staged changes or the whole working tree for keys, tokens and passwords, and shows masked findings in the Problems panel.

**Dev Flow.** Your branch, pull or merge request, CI and Jira ticket in one view. It is built for one workflow: GitHub or GitLab with Jira, feature branches named after the ticket, pull requests into `develop`.

**AI workbench.** Chat with Claude Code, Codex CLI, Copilot CLI, an API model or your own command, and fix terminal errors in one click. Terminal Issues explains each error and hands it to the chat.

See the [user guide](docs/user-guide.md) for every tool and setting.

## Requirements

- VS Code 1.93 or later, on a trusted local or remote workspace.
- The Toolbox, API Client and Secret Guard need nothing else (Secret Guard uses `git`).
- AI chat needs the `claude`, `codex` or `copilot` CLI, an API key, or any command you add as your own agent. Dev Tool looks on your PATH and in the usual install folders. If yours is elsewhere, run **Dev Tool: Set Up Chat Agents** (or **Set up agents** in the chat's ⋯ menu) to point to it.
- Dev Flow needs a GitHub or GitLab repository, a token for that server and, for tickets, a Jira Cloud site.
- Connections need a client program on your computer for what you save. See below.

### Connection requirements

Dev Tool does not bundle an SSH client or database clients. It starts the ones on your computer, so install what you use. Open **Dev Tool: Connection Requirements** (or the Connections page) to see what is found and what is missing. Dev Tool also warns you when you add a connection whose program is missing, and once when VS Code starts if saved connections need one.

| For         | Program   | Windows                                                                                       | macOS                       | Linux                                |
| ----------- | --------- | --------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------ |
| SSH servers | `ssh`     | Turn on **OpenSSH Client** in Settings > Apps > Optional features, or install Git for Windows | Included                    | `sudo apt install openssh-client`    |
| PostgreSQL  | `psql`    | PostgreSQL "Command Line Tools"                                                               | `brew install libpq`        | `sudo apt install postgresql-client` |
| MySQL       | `mysql`   | MySQL Shell or Server                                                                         | `brew install mysql-client` | `sudo apt install mysql-client`      |
| SQLite      | `sqlite3` | sqlite-tools from sqlite.org                                                                  | Included                    | `sudo apt install sqlite3`           |

If a program is installed somewhere unusual, choose **Locate...** on the Connections page or set `devtool.ssh.path`, `devtool.db.psqlPath`, `devtool.db.mysqlPath` or `devtool.db.sqlite3Path`. To connect with PuTTY or another SSH client, set `devtool.ssh.command` (see the [user guide](docs/user-guide.md#connections)). Agents' `ssh_run` tool needs OpenSSH.

## Privacy and safety

The Toolbox works offline. The API Client, Dev Flow and the AI features use the network only as described in [PRIVACY.md](PRIVACY.md). Tokens and API keys are kept in VS Code secret storage.

AI agents can change files or run commands in the _Auto edit_ and _Full access_ modes. Both are off until you choose them.

## Limits

- JWT decoding does not verify the signature.
- The SQL formatter is a layout helper, not a full parser.
- Secret masking and secret scanning are best effort.
- The diff tool accepts up to 5,000 lines per side.

## Support

Report problems at [GitHub issues](https://github.com/root-Shubh/sv_devtools/issues). Contributors: see the [developer guide](docs/developer-guide.md).

## License

All rights reserved. See [LICENSE](LICENSE) for the terms of use.
