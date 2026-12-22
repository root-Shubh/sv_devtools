# Changelog

All notable changes to Dev Tool are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [1.0.5] - 2026-12-22

### Added

- **Configurable timeouts and limits:** the chat's silence notice and an optional run limit, agent tools, Dev Flow requests and git, the API Client, terminal capture, attachments and the code index. Defaults are unchanged.
- **Configurable workflow rules:** protected branches, base branch, promotion chain, and branch and commit formats.

### Changed

- **Verbose mode is readable.** One collapsed entry per event with time, type and summary, instead of one block of raw text. Errors, retries, failed hooks and error output are marked, with an **Errors only** filter and a **Copy** button on each entry.
- Likely secrets are now masked in verbose mode, on screen and in **Output → Dev Chat**.

## [1.0.4] - 2026-12-22

### Fixed

- **Verbose** in Dev Chat now turns on. In 1.0.3 the button changed its look but did nothing.
- **Toolbox search** (**Ctrl+K**): clicking a result, or pressing Enter on it, opens the tool again.

## [1.0.3] - 2026-12-22

### Added

- **GitLab in Dev Flow.** Merge requests, pipelines and promotion work for gitlab.com and your own server (`devtool.gitlab.url`), including nested groups, over HTTPS and SSH. The provider is read from `origin`; a switch in the view (`devtool.flow.provider`) sets it for the workspace.
- **Verbose mode in Dev Chat.** A **Verbose** button shows the exact command, folder and request sent to the agent, and the raw output and exit code that come back. Environment variables are shown by name only. It is off by default.

### Fixed

- **Dev Chat no longer just sits on "Working...".** After 30 seconds with nothing to show it says so, with what to try and anything the agent reported. The command, exit code and errors are logged under **Output > Dev Chat**.
- **Stop** ends everything the agent started. On Windows the program doing the work could be left running.

## [1.0.2] - 2026-12-22

### Added

- **Chat agents are configurable.** Locate each agent's program, add extra arguments, set the working folder and environment, and add your own agent (any command that reads a request and prints an answer). Run **Set Up Chat Agents** or press **Set up** in the chat. When an agent is missing the chat says so before you send anything. Dev Tool also searches the usual install folders, not only the PATH.
- **Connections no longer assume `ssh`.** The page has a Requirements section that shows which programs (ssh, psql, mysql, sqlite3) are found and which your saved connections need, with install steps and **Locate...**. The form warns before you save, and you are reminded once when VS Code starts. New settings: `devtool.ssh.path`, `devtool.ssh.command` (connect with PuTTY or another client) and one path setting for each database client. Install steps are in the README.
- **Terminal Issues page.** Each open terminal is a section. Selecting an error shows what it is, where it happened, the call chain, where in the output it sits, likely causes and things to try. **Fix with Dev Chat** opens the chat and sends the error with its analysis. It explains and changes nothing unless you set `devtool.terminal.fixMode` to `auto`.

### Changed

- **Dev Chat** formats replies instead of showing raw Markdown, and shows tool steps inline, between the text, as they happen.
- **Clear** in Terminal Issues now clears the issues, not the terminals. A command that is still running keeps its place and only new output is analysed. There is also a Clear button on each terminal.
- A key file path such as `~/.ssh/id_ed25519` in a saved server is now expanded before use.

## [1.0.1] - 2026-12-20

### Added

- Color tool: pick a colour from a wheel, a gradient square or, with a dropper, from any image (choose, paste or Shift-drag it), with brightness and opacity sliders. The picker replaces the two text boxes and can also set the background to test against.
- **Cron** (was _Cron explainer_) now has a builder: common schedules and a rule for each of the five fields. Pasting an expression fills the builder. The explanation now mentions both day rules when both are set.
- **Connections** page: saved SSH servers, databases and service tokens as cards, with one form to add or edit them. It replaces the one-question-at-a-time boxes. Saved connections and secrets carry over unchanged.
- Tidier side bar: the other views start collapsed under Chat on a new install, Dev Flow actions are a compact grid and the Chat header takes less room.
- Base64 decode shows images and other files: preview, type, size, hex dump, **Save as file** and **Pick colours from it**. Data URIs are accepted.

### Changed

- The extension is published as `svroot.sv-devtools`. If you installed an earlier `.vsix` (`root-shubh.sv-devtools`), uninstall it first.

## [1.0.0] - 2026-12-20

First public release.

### Toolbox

- One searchable panel (**Ctrl+Alt+W**, command bar on **Ctrl+K**) with favourites and recent tools.
- Text diff and Quick Diff, regex playground and library, JSON format, validate and compare, encoders and decoders, hashes, UUIDs, timestamps, JWT decoding (the signature is not verified there) and developer references.
- Right-click actions on selected text and files.
- Smart detection of pasted text, layered Magic decode, Smart Paste and reusable recipes.
- Colour tool, palette lab and contrast checks, converters between JSON, YAML, TOML, XML, CSV and NDJSON, JSON to types, and a table viewer.

### API Client

- Requests with environments and secret variables, collections, history without credentials, cURL import, code generation and `.http` files. Cloud metadata addresses are blocked by default.

### Dev Flow and Secret Guard

- Branch, pull request, CI and Jira ticket state in one view, with confirmed actions. It follows a Jira plus GitHub workflow with `develop` as the base branch.
- Secret scanning of staged changes or the working tree, with masked findings in the Problems panel.

### AI workbench

- Chat with Claude Code, Codex CLI, Copilot CLI or an API model, attach terminal output, Problems, selection or diff, and fix terminal errors with an agent.
- Shared local tools for CLI agents: code search and Code Map, saved SSH hosts and databases, GitHub, GitLab and Jira lookup.
