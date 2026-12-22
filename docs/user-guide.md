# User guide

This guide describes every Dev Tool feature. For installation and development see the [README](../README.md) and the [developer guide](developer-guide.md).

## Finding tools

- **Sidebar:** click the **Dev Tool** icon in the Activity Bar. The **Tools** view lists six categories.
- **Search:** click the search icon in the Tools view title, or press **Ctrl+Alt+D** (Cmd+Alt+D on macOS). Type words from a tool's name, purpose or category.
- **Favourites:** hover a tool and click the star to pin it. Favourites appear at the top of the view.
- **Recently used:** the last five tools you opened appear under **Recently Used**.
- **Command palette:** every feature is also a command starting with _Dev Tool:_.

### Keyboard shortcuts

| Action                             | Windows / Linux | macOS     |
| ---------------------------------- | --------------- | --------- |
| Search tools                       | Ctrl+Alt+D      | Cmd+Alt+D |
| Regex Playground                   | Ctrl+Alt+R      | Cmd+Alt+R |
| JSON Formatter                     | Ctrl+Alt+J      | Cmd+Alt+J |
| Text Diff                          | Ctrl+Alt+T      | Cmd+Alt+T |
| Smart Paste (detect the clipboard) | Ctrl+Alt+M      | Cmd+Alt+M |

### Right-click actions

Select text in any editor and right-click. The **Dev Tool** section offers:

- Base64 Encode Selection and Base64 Decode Selection
- Format JSON Selection
- Remove Duplicate Lines
- SHA-256 Selection
- Compare Selection with Clipboard
- Open Selection in Regex Playground

## How output works

Most tools work the same way:

1. They read your **selection**, or the **whole document** if nothing is selected.
2. They show the result in a **new document** beside your editor.
3. If you started from a selection or document, a notification offers **Replace source**. Your text changes only if you click it.

Results that are also useful as text are copied to the clipboard (generators, UUIDs).

## AI workbench

Needs VS Code 1.93 or later.

- **Chat:** a coding harness in the sidebar or in its own window.
  - **Header:** the conversation's title, **History** (the list button), **New** (+), and the menu (⋯) with **Set up agents**, **Pop out**, **Verbose** and **Claude folder**. Below it: the agent (Claude Code, Codex, Copilot, API model, or one you added), the mode (_Read only_, _Auto edit_ or _Full access_) and the **Chat / Terminal** switch. The mode applies to the built-in agents; a custom agent runs exactly the command you defined. See [Setting up chat agents](#setting-up-chat-agents).
  - **Replies** are formatted (headings, tables, code with **Copy**, links that open project files) and appear as the agent produces them. Each tool it uses is a card that shows _running_, _done_ or _failed_; open it for the command or input, the output, and **Open file**. An edit shows its change as a diff, taken from what the agent asked the tool to do (long ones are cut). Codex reports which files changed but not how, so there is no diff for it.
  - **Message box:** switch on **Terminal**, **Problems**, **Selection** or **Git diff** to attach them. With Claude Code, type `/` to pick a command or skill from the project's and your `.claude` folders: arrows move, **Enter** or **Tab** completes, **Esc** closes. Only the text you see is sent. The button is **Send**, and **Stop** while a reply is running; Stop ends the agent and everything it started (Claude Code keeps the conversation; see below).
  - **Status line:** the model, the session id (the whole id on hover) and the tokens the last reply used, as far as the agent reports them: Claude Code reports all three, Codex the session and tokens. Tokens in include cached ones; Claude Code's do not count its subagents.
- **Claude Code conversations:** one Claude Code process runs for the whole chat, so only your first message waits for it to start, and it remembers what it read and ran. Each message sends just your new text and what you attach to it. Slash commands such as `/usage` act on this conversation when typed on their own. **Stop** ends the current reply; if a tool is running, Claude Code and everything it started are ended, and your next message resumes the conversation. Changing the mode or Claude Code's settings restarts it and resumes too, as does the next message after VS Code restarts; the chat shows that conversation again. **New** ends the conversation. The other agents and the API model are sent the chat so far with each message.
- **History (past Claude Code sessions):** **History** (the list button) in the chat lists the sessions Claude Code has saved on this computer, including those started in a terminal, with title, date, number of messages and project. It shows the open folder's sessions; **All projects** shows the rest (also shown when the folder has none). The search box looks through what you and Claude wrote: every word must appear somewhere in the session, in any case. Tool output and attachments Claude Code added are not searched. At most 200 are listed, so search to narrow. Click one to see it, with **Show earlier** for older messages. Your next message continues that session, with Claude Code, in the folder it was started in (shown at the top), where _Auto edit_ and _Full access_ then apply. If that folder is gone the conversation is read only. Other agents are not sent the older messages. Nothing is set up for this: sessions are read from `CLAUDE_CONFIG_DIR` (also from `devtool.ai.env`), else `~/.claude`. **Choose folder** or `devtool.claude.folder` points elsewhere; that folder is then also given to Claude Code as `CLAUDE_CONFIG_DIR`, so it must be one you are signed in with.
- **Verbose:** **Verbose** in the chat's ⋯ menu lists, from your next message, under each reply, everything sent and received, one collapsed line per event with its time, type and a short summary. Expand a line for the full event and **Copy** it. The list is closed until you open it, and its title counts the errors. Errors, retries, failed hooks and error output are marked, and **Errors only** hides the rest. Long lists at start-up are counted. Likely secrets are masked, but check before sharing. The same entries are written to **Output → Dev Chat**. Claude Code stays running between messages, so the command appears only when it is started, and its repeated start-up event is listed as `turn` after the first `init`. The chat keeps the newest 500. For the API model it shows the address and request body, not the headers, which hold your key.
- **Chat shows nothing:** after 30 seconds the chat says so. The command, exit code and errors are under **View → Output → Dev Chat**. An agent that works in a terminal but not in the chat often needs environment variables that only your terminal sets, such as a gateway or proxy: add them to `devtool.ai.env`.
- **Chat / Terminal (Claude Code):** one conversation, in the chat or in Claude Code's own interactive session. **Terminal** ends the chat's Claude Code process and runs `claude --resume` for this conversation in a terminal inside the chat panel (`--session-id` when nothing has been said yet), in the same folder, with the same CLI path, environment, extra arguments and tools, and in the permission mode picked in the chat (_Full access_ asks first). Text in the message box, with what you attached, is handed to it. **Chat** reads the session again, shows what happened in the terminal, and your next message continues it.
  - The switch shows which side is live. While the terminal is live the chat takes no messages. While the chat is live the terminal stays open, and **Terminal** goes back to it; sending a message from the chat closes it first, including anything it is still doing, so that only one side ever writes to the conversation.
  - Closing the terminal returns the conversation to the chat. **New** and opening another conversation from **History** close the terminal too, and ask first if it is the live side. You cannot switch while a reply is running: press **Stop** first.
  - The terminal in the panel keeps running while the view is hidden, and ends when the window is reloaded or VS Code closes; the conversation is kept. **Ctrl+C** copies selected text and otherwise interrupts; **Ctrl+V** pastes.
  - Set `devtool.ai.terminal` to `window` to use VS Code's own terminal instead (it is also used if VS Code's terminal library cannot be loaded). That terminal survives a window reload and is found again (Dev Tool's connection tools in it stop working until it is started again). After VS Code itself restarts, the chat is the live side. If you quit Claude Code in the terminal and the shell stays, **Terminal** starts it again when VS Code's shell integration is on; without it, close the terminal. `/clear` and `/resume` typed in the terminal move to another conversation, which **History** lists.
- **Terminal (other agents):** opens the CLI's own interactive session, separate from the chat.
- **Terminal Issues:** errors and warnings from your commands, in one section for each open terminal. See [Terminal Issues](#terminal-issues). **Ctrl+Alt+F** fixes the latest with your agent in its terminal.
- **Connections:** saved SSH hosts and databases, plus **Set Service Token** for GitHub, GitLab and Jira. CLI agents use them through a local tool server. See [Connections](#connections).
- **Code Map:** **Dev Tool: Open Code Map** shows what each file imports and what imports it.
- **Toolbox:** **Ctrl+Alt+W** opens the searchable panel that holds most of the tools below. See [Toolbox](#toolbox).

### Setting up chat agents

Not everyone installs their tools the same way, so nothing about them is assumed. Dev Tool finds an agent from the location in Settings, then your PATH, then the usual install folders (such as `~/.local/bin`, Homebrew and npm global folders). If the chat says an agent was **not found**, press **Set up** in the chat (or **Set up agents** in its ⋯ menu), or run **Dev Tool: Set Up Chat Agents**. For each agent you can locate the program, add extra arguments, and test it.

| Setting                                             | What it does                                                                                                      |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `devtool.ai.claudePath`, `codexPath`, `copilotPath` | Where the program is. Empty searches for it.                                                                      |
| `devtool.ai.claudeArgs`, `codexArgs`, `copilotArgs` | Extra arguments added to every run, one entry each (for example `["--model", "sonnet"]`).                         |
| `devtool.ai.cwd`                                    | The folder agents run in. Empty uses the first open folder. Supports `~`, `${workspaceFolder}` and `${env:NAME}`. |
| `devtool.ai.env`                                    | Environment variables for every agent (a config folder, a proxy).                                                 |
| `devtool.ai.customAgents`                           | Your own agents, below.                                                                                           |

**Your own agent** is any command that reads a request and prints an answer. Add one with **Set Up Chat Agents > Add your own agent**, or in settings:

```json
"devtool.ai.customAgents": [
  {
    "id": "aider",
    "label": "Aider",
    "command": "aider",
    "args": ["--message-file", "{promptFile}"],
    "prompt": "file",
    "output": "text"
  }
]
```

- `prompt`: `"stdin"` (default) sends the request on standard input. `"file"` saves it to a file and replaces `{promptFile}` in `args` with its path. The request is never put on the command line itself.
- `output`: `"text"` (default) shows what the program prints. `"claude"` and `"codex"` read those tools' JSON streams, so steps and touched files show up.
- `terminalArgs` (optional) are the arguments of the **Terminal** button. `cwd` and `env` (optional) apply to this agent only. `{workspace}` in `args` is the working folder.
- Custom agents do not get the shared tool server (code search, connections, GitHub and so on).

These settings can only be set in your user settings, not in a workspace, because they decide which programs run.

## Terminal Issues

Terminal Issues records errors and warnings from commands run in your terminals. This needs shell integration, which VS Code turns on by default. Each open terminal is a section of its own (agent terminals are left out), with the commands that had problems and their errors under it. Closing a terminal removes its section.

- **Clear** (the button on the view, or on a terminal) removes the _issues_. The terminal stays listed, and a command that is still running keeps its place and shows only what it prints next.
- **Select an error** to open the **Terminal Issues** page. It shows what kind of error it is and its code, the message, the file and line (click to open it), the call chain from where the program started to where it failed (your own code highlighted, library frames folded), where in the command's output the problems are, the lines around it, and likely causes and things to try. The hints are patterns on your computer; nothing is sent anywhere.
- **Fix with Dev Chat** opens the chat with your default agent and sends the error, its analysis and the command output. By default the agent explains the cause and the fix and changes nothing (_Read only_). Set `devtool.terminal.fixMode` to `auto` to let it edit project files (_Auto edit_); **Review changes** then appears afterwards. It never uses _Full access_. A custom agent runs your own command, so this setting does not limit it.
- **Copy details** puts the analysis on the clipboard. Secrets in the output are masked.

## Toolbox

The Toolbox is one panel for the text tools: a tool list on the left, your input in the middle, and a result view made for each kind of tool. It follows your VS Code theme (dark, light and high contrast) and respects the _reduce motion_ setting.

- **Find a tool:** press **Ctrl+K** (or **/** when you are not typing in a box) to open the command bar. Type a few letters in any order, such as `b64` or `jf`. **Up** and **Down** move, **Enter** opens, **Ctrl+Enter** adds or removes a favourite, **Esc** closes. With nothing typed it lists your favourites, then your recent tools, then everything. If another shortcut takes **Ctrl+K** first, use **/** or the _Find a tool_ button.
- **Favourites and recent tools:** the star next to the tool name adds a favourite. Favourites sit at the top of the tool list. Both lists are remembered between sessions. _Dev Tool: Clear Favourites and Recently Used_ resets them.
- **JSON format and JSON validate:** a tree you can fold and unfold, with a _Raw_ switch for the plain text. Choose 2 spaces, 4 spaces or tabs. When the JSON is invalid, the result shows the line and column with the lines around it. Arrays with many items show 100 at a time.
- **JWT decode:** header and payload in separate cards, an expiry chip (_Not expired_, _Expired_, _Not yet valid_ or _No expiry claim_) and the issue, not-before and expiry times with how long ago or ahead they are. The Toolbox never verifies the signature, so it always says _Signature not verified_ (or _Unsigned token_ for `alg: none`). To check an HS256, HS384 or HS512 signature, use the JWT Decoder command and choose _Verify with a secret (HMAC)_. _Not expired_ only means the clock check passed.
- **Text diff:** the two texts side by side with changed lines paired, line numbers, and long unchanged stretches folded. _Ignore whitespace_ and _Ignore case_ are switches above the inputs. For large files use the diff editor.
- **JSON compare:** a table of every change with its path, the value before and the value after.
- **Timestamp converter:** seconds and milliseconds, ISO 8601, the weekday, how long ago or ahead it is, and the time in this machine's zone, UTC, New York, London, Kolkata and Tokyo. Each value has a copy button.
- **SHA-256, SHA-512, MD5, Base64 and URL tools:** the result as copy chips: hex, upper case and Base64 for hashes; standard and URL-safe for Base64; component and whole-URL for URL encoding.
- **Every other tool** uses the same two panes: input on the left, result on the right, with _Copy_, _Replace_ and _Use result as input_.
- **Status bar:** the bottom of the panel shows whether the last run worked, how long it took, and the input and output sizes.

### Magic: smart detection and recipes

- **Detected rows:** paste or type more than a few characters into the command bar (**Ctrl+K**) and the top rows read _Detected: ..._ with the tool that fits and how sure the guess is. It recognises JSON, JWT, Base64 (also double encoded) and base64url, URL and percent encoding, query strings, hex, Unix time, ISO dates, UUID and ULID, cron, CSS colours, SQL, XML and HTML, CSV, simple YAML, cURL commands, semantic versions, IPv4, IPv6 and CIDR, email lists and regex literals. **Enter** opens the best match with your text already in the input. Pasted lines are kept whole. Pasting into the input box shows a _Looks like ..._ strip with a button when the text fits another tool.
- **Magic decode:** peels layers of encoding one step at a time (Base64, URL, hex, HTML entities, Unicode escapes, JSON strings and JWT payloads), up to 5 steps. Every step is shown with the transform used, such as _Base64 decode > URL decode > JSON_, and an _Open in_ button hands that step to the matching tool. It stops when the next step would give binary data, when a result repeats, or when nothing is left to decode.
- **Smart Paste:** _Dev Tool: Smart Paste (Detect Clipboard)_ (**Ctrl+Alt+M**) reads the clipboard once, detects it and opens the Toolbox on the best tool with the text filled in. The clipboard is read only when you run this command. The setting `devtool.magic.watchClipboard` (off by default) makes the open Toolbox check the clipboard whenever you switch to it and offer a _Use clipboard_ button. Nothing leaves your machine.
- **Recipes:** open _Recipe builder_ in the Toolbox. A recipe is a list of tools run top to bottom, each feeding the next. Add steps, move them up and down, switch a step off, and open a step's _Output_ to see what it produced. If a step fails the chain stops, that step is marked _Failed_ with the message and the later steps show _Not run_. _Save_, _Rename_ and _Delete_ manage your recipes (up to 50, 20 steps each). _Export_ copies a recipe as JSON text and _Import_ reads it back; recipes that name an unknown tool are refused. Five recipes come built in: _Decode JWT payload_, _URL-decoded JSON pretty_, _Base64 JSON to TypeScript types_, _Epoch to ISO_ and _Query string to JSON_.
- **Run Recipe:** _Dev Tool: Run Recipe on Selection or Clipboard_ lets you pick a recipe and runs it on the editor selection, or on the clipboard when nothing is selected. The result opens in a new document, is copied, or replaces the selection after you confirm. The status bar of the Toolbox shows the steps and the time of the whole chain.
- **New small tools:** JWT payload, Query string to JSON, Epoch to ISO date, UUID and ULID inspector, Colour converter, YAML to JSON (maps, lists and plain values only), cURL command reader, Semantic version, IP address and CIDR, and Email list cleaner.

## Decoding images and files

**Base64 decode** shows text as before. When the bytes are a file (PNG, JPEG, GIF, WebP, BMP, ICO, PDF, ZIP, gzip, WAV, MP3, MP4) or are not text at all, it shows the type, the size and a hex dump, previews images, and offers **Save as file** and, for images, **Pick colours from it**. Data URIs such as `data:image/png;base64,...` work too. Nothing is opened or run.

## Connections

Run **Dev Tool: Manage Connections** (the plug button on the Connections view). The page lists SSH servers, databases and the GitHub, GitLab and Jira tokens as cards. **Add connection** opens one form with every field; **Edit** reuses it. Leave a password or token empty to keep the saved one. **Delete** and **Remove token** ask first. Saved secrets are never shown again and are never sent to the page.

### Requirements

Connections start programs that are already on your computer: an SSH client (`ssh`) and, for databases, `psql`, `mysql` or `sqlite3`. The **Requirements** section at the top of the page shows which are found and which your saved connections need. If one is missing the page says how to install it, the form warns you before you save, and Dev Tool reminds you once when VS Code starts. Install steps for each system are in the [README](../README.md#connection-requirements).

If a program is somewhere Dev Tool does not look, press **Locate...** on its card, or set it:

| Setting                                                                 | What it does                                                                                                  |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `devtool.ssh.path`                                                      | The `ssh` program. Empty searches the PATH and places such as the Windows OpenSSH folder and Git for Windows. |
| `devtool.db.psqlPath`, `devtool.db.mysqlPath`, `devtool.db.sqlite3Path` | The database clients.                                                                                         |
| `devtool.ssh.command`                                                   | Connect with another SSH client, such as PuTTY.                                                               |

`devtool.ssh.command` is a template with the placeholders `{target}` (`user@host`), `{host}`, `{user}`, `{port}` and `{key}`. Text in square brackets is left out when a value inside it is empty. For example `plink -ssh [-P {port}] [-i {key}] {target}`. The agents' `ssh_run` tool still uses OpenSSH, so it needs `ssh` even when you connect with another client.

## Claude folder

Run **Dev Tool: Manage Claude Folder** (the library button on the Tools view, or **Claude folder** in the chat's ⋯ menu) to see what is in `.claude`, for the open project and for you (`devtool.claude.folder`, else `CLAUDE_CONFIG_DIR`, also when set in `devtool.ai.env`, else `~/.claude`). The tabs are **Skills**, **Agents**, **Commands** and **Settings**; type in **Filter** to narrow them.

- **Create:** **+ New** writes a skill (`skills/<name>/SKILL.md`), agent (`agents/<name>.md`) or command (`commands/<name>.md`) from a template and opens it. New Claude sessions pick it up. Names are lower-case letters, digits and hyphens.
- **Open and edit:** **Open** shows the file in the editor. **Edit** changes it on the page; a save that would leave broken frontmatter or JSON is refused and the file stays as it was.
- **Disable and Enable:** Disable moves the item to `.claude/disabled/`, where Claude Code does not look, and Enable moves it back. Nothing in it changes. In a shared project this shows up in Git.
- **Delete:** asks first, then moves the file (for a skill, its folder) to the trash.
- **Invalid files** are marked with the reason and are never changed for you.
- **Settings** lists permissions, hooks, environment variable names and MCP servers from `settings.json`, `settings.local.json`, `.mcp.json` and (read only, MCP servers only) `.claude.json`. Secret values are masked. A file that holds secrets can only be edited in the editor. The masking of secrets written inside commands is best effort, so check before sharing your screen.

Links that lead outside a `.claude` folder are listed but not read or changed. Plugin and organisation-managed items are not shown.

## Cron

Open **Cron** in the Toolbox. Choose a common schedule or set each field (**Every**, **Every N**, **From a range**, **Chosen**), or paste an expression into the box at the top to fill the controls. The result explains it and lists the next five run times in local time. Rules the controls cannot show, such as `1-10/2`, stay as typed.

## Color and Data Lab

Open these from the Toolbox tool list (groups _Color_, _Data_ and _Convert_) or with **Ctrl+K**. Everything runs inside the extension: nothing is sent anywhere and no extra package is installed.

### Color tool

Pick the colour instead of typing it:

- **Wheel:** hue and saturation, with a brightness slider.
- **Gradient:** saturation and brightness in a square, with a hue slider.
- **Image:** choose an image, paste a screenshot with **Ctrl+V** or hold **Shift** and drop a file, then click a pixel. A magnifier shows the pixels under the dropper.

The wheel and the gradient work from the keyboard with the arrow keys (**Shift** for bigger steps). The opacity slider adds alpha. The **Colour** and **Background** buttons choose which of the two you are picking. To enter an exact value, paste it into the field next to the swatch: hex (`#1f6feb`, `#fff`, `#1f6feb80`), `rgb()`, `hsl()`, `hsv()`, `oklch()`, `oklab()` or a CSS name. The view shows the swatch, the nearest named colour, every conversion as a copy chip, and WCAG 2 contrast against white, a dark editor background and an optional background of your own. Each verdict shows an icon and words (_AA text: pass_, _AAA text: fail_, _AA large text_, _UI parts_), never colour alone. It also shows white and black text on your colour, an 11-step tints and shades ramp (click a step to copy it) and your colour as seen with protanopia, deuteranopia, tritanopia and monochrome vision (Machado, Oliveira and Fernandes 2009, full severity).

#### Try a colour as a theme

Below the picker, choose **Dark** or **Light** and press **Try as theme** to see the whole window in the picked colour, with syntax colours from its complement and neighbouring hues. Text and syntax keep at least 4.5:1 contrast for any colour. Try as many colours as you like, then press **Reset theme** to get yours back, also after a restart.

While a theme is being tried, these **user** settings are changed: `workbench.colorCustomizations`, `editor.tokenColorCustomizations`, `editor.semanticTokenColorCustomizations` (semantic colouring is switched off), `workbench.colorTheme` (the built-in Default Dark Modern or Default Light Modern underneath) and, if it is on, `window.autoDetectColorScheme`. Your values are saved first and your theme-scoped `[Theme Name]` blocks are left alone. What you change by hand during a try is kept by Reset. Comments written inside those settings in `settings.json` are not kept, and workspace settings still win over user settings.

### Palette lab

Paste colours, one per line or comma separated (CSS variables such as `--brand: #1f6feb` keep their names). Choose a purpose and a mode; the second box takes a surface colour (white in light mode, `#1e1e1e` in dark mode by default).

- **Categorical** palettes are checked for: lightness band (OKLCH L 0.43 to 0.78 light, 0.48 to 0.70 dark), chroma floor (C at least 0.10), protan and deutan separation between neighbours (Delta E in OKLab x100, at least 8; 6 to 8 only with labels), tritan separation (reported), a normal-vision floor (neighbours at least 15) and contrast against the surface (3:1; a warning means the marks need labels or a table).
- **Sequential** ramps need monotone lightness, visible steps (at least 0.06 apart) and one hue. **Diverging** palettes need an odd number of colours, a neutral middle, arms that step evenly toward it and two distinct end hues.
- The table shows _Pass_, _Warn_, _Fail_ or _Info_ with an icon for each check and names the worst pair.
- **Pairwise Delta E** is a heat table for normal, protan, deutan and tritan vision. Cells under the limit are marked with `!` and a dashed outline; neighbours are outlined.
- **Suggest fix** moves lightness and chroma (hue is kept; greys are given a hue) until the checks pass, or says it could not. _Use suggested colours_ puts the result in the input.
- **Export** as CSS variables, JSON, TypeScript, Android `colors.xml` or a Swift `Color` extension.

### Token contrast pairs

Paste design tokens, one per line (`--text: #111111`). Tokens whose names say text, foreground, ink, icon or label are checked on tokens that say background, surface, canvas or paper. If no names match, every pair is checked. The worst pair comes first, with AA text, AAA text and UI verdicts.

### Data converter

_Data converter_ converts between JSON, YAML, TOML, XML, CSV and NDJSON (choose _From_ and _To_, or leave _From_ on Auto). There are also one-click tools such as _JSON to YAML_ and _XML to JSON_.

- **YAML** support is a documented subset: comments, block maps and sequences, plain, single and double quoted scalars, null, booleans and numbers, flow lists and maps, literal (`|`) and folded (`>`) block scalars with `-` and `+`, and one document. Anchors, aliases, tags, `?` keys, several documents and multi-line quoted strings give a clear error with the line number.
- **TOML** reads tables, arrays of tables, inline tables, multi-line strings and dates (kept as text). TOML has no null, and it writes plain values before tables, so a JSON object's keys may be reordered on the way out.
- **XML** maps attributes to `@name` keys, text beside attributes or children to `#text`, and repeated children to an array. Numbers come back as text. Comments and the DOCTYPE are skipped and custom entities are not expanded.
- **CSV** reads a header row, detects `,` `;` tab or `|`, and (optionally) turns numbers and booleans into JSON values. Values with leading zeros stay text. Nested values are written as JSON text in a cell.
- Key order is kept as written, except that JavaScript lists whole-number keys such as `"10"` first. Input over 2 million characters, more than 100,000 rows or nesting deeper than 100 levels is refused with a message.

### JSON to types

_JSON to types_ writes TypeScript, Go structs, Rust (serde), Python dataclasses and TypedDicts, C#, Kotlin data classes, Swift Codable, Zod schemas and JSON Schema (draft 2020-12). Array items are merged: a key missing from some items becomes optional, `null` makes a type nullable, a mix of whole numbers and decimals becomes a decimal. Date, date-time and UUID strings get matching types, and a small repeated set of words (such as `open` and `done`) becomes an enum.

### Table viewer

Paste a JSON array of objects (or an object holding one), NDJSON, CSV or a YAML list. The table sorts when you click a column heading, filters across all columns or one, and has column widths you can drag (or change with the left and right arrow keys on the handle). Each column has a type badge. _Column statistics_ lists distinct values, nulls, min and max, and a small ten-bar histogram for numbers with the extremes labelled. _Copy CSV_, _Copy JSON_ and _Copy Markdown_ copy the rows as currently sorted and filtered. At most 5,000 rows are shown; a note says when the input had more (statistics still use every row).

## Text & Diff

### Text Diff

Opens two empty editors side by side in VS Code's diff view. Paste or type into either side.

- **Diff summary** (command palette): counts added, removed and unchanged lines. You can choose _ignore whitespace_ and/or _ignore case_ first.
- **Copy Differences**: copies only the changed lines, prefixed with `+` (added) and `-` (removed).
- **Swap Diff Sides** and **Clear Diff Inputs**: swap the two sides or empty both.

Limits: more than 5,000 lines per side is refused with a message. The diff view itself follows VS Code's own whitespace settings; the ignore options apply to the summary and copy actions.

### Quick Diff

Three modes, chosen from a quick pick:

- **Selection vs Clipboard:** compares the selected text with what is on your clipboard.
- **Two Selections:** select the first block, run the command, select the second block, run it again.
- **Two Files:** pick two files; they open in the diff view.

The two selection modes also open a unified diff (like `diff -u`) with three lines of context around each change. The two-file mode opens the native diff only.

### Text Utilities

Pick an action from the list. Each one works on the selection or the document:

- Remove duplicate lines (optionally ignoring case)
- Sort lines A–Z or Z–A
- Reverse lines, trim whitespace on each line, remove empty lines
- Convert line endings to LF or CRLF
- Find and replace: literal text, regular expressions with `$1` groups, or ignore case
- Count characters (Unicode-aware), words and lines

## Regex

### Regex Playground

Run **Regex Playground** (or Ctrl+Alt+R). You will be asked for:

1. **Pattern**, without slashes, for example `\d{3}-\d{4}`.
2. **Flags:** `i` (ignore case), `m` (multiline), `s` (dot matches newlines), `u` (Unicode). The `g` flag is always on.
3. **Engine:** JavaScript is used for matching. Python and Java show warnings about known differences.

Matches are highlighted in a test document. Edit that document and the highlights update. A notification shows the match count and the groups of the first match. Matches are capped at 1,000.

Other regex commands:

- **Regex Replace Preview:** enter a replacement such as `$2 $1` or `$<name>`. The result opens in a new document; your text is not changed.
- **Copy Regex:** copies the pattern as `/pattern/flags`.

### Regex Library

Choose a ready-made pattern: email, phone number, HTTP(S) URL, IPv4 address, ISO date, UUID, integer, decimal, alphanumeric, whitespace, HTML tag, strong password, hex colour. The pattern loads into the playground. Each pattern is tested against valid and invalid examples. Check the engine notes before using a pattern outside JavaScript.

## JSON & Data

### JSON Formatter

Run **JSON Format / Minify / Validate** (or Ctrl+Alt+J) and pick an action:

- **Format:** pretty-prints with two-space indentation.
- **Minify:** removes all whitespace.
- **Validate:** reports _Valid JSON_, or the line and column of the first syntax error.

### JSON to TypeScript

Turns a JSON sample into TypeScript interfaces:

- Nested objects become their own named interfaces.
- `null` becomes `T | null`.
- A key missing from some array items becomes optional (`key?`).
- Arrays of mixed types become unions.
- Keys that are not valid identifiers are quoted.

The root type is named `Root`.

### JSON Utilities

- **JSON to CSV:** the input must be an array of objects. Headers are the union of all keys. Values containing commas, quotes or line breaks are quoted.
- **CSV to JSON:** the first row is the header. Quoted fields may contain commas and newlines. Values stay as text.
- **JSONPath extract:** supports `$`, `.key`, `["quoted key"]`, `[0]` and `[*]`. One match prints as a value; several print as an array.
- **Escape / Unescape JSON string:** converts text to and from a JSON string literal.

### JSON Comparator

Available from the tool list. Paste the two documents in the input boxes and choose a mode:

- **Ignore key order** (default): `{"a":1,"b":2}` equals `{"b":2,"a":1}`.
- **Key order matters**: reports a change when the key order differs.

The result lists each change with its path, for example `+ $.user.roles[1]`, `- $.id`, or `~ $.name: "a" -> "b"`.

## Encoding & Conversion

- **Base64:** encode or decode UTF-8 text. Accepts URL-safe characters and line breaks. Empty input stays empty.
- **URL:** encode a query value (`component`), encode a whole URL (`full`), or decode. Decoding can treat `+` as a space, as form data does.
- **Encoding and conversion:** HTML entities (encode/decode), Unicode escapes (`\uXXXX`, `\u{...}`), text to and from hex, text to and from binary (8-bit groups), string escape and unescape.
- **Timestamps:** Unix time to date (seconds and milliseconds are detected by size), date to Unix seconds and milliseconds, and the current time. Results show ISO UTC, readable UTC and your local zone.

## Generators

- **ULID:** sortable 26-character IDs (time-ordered, then random). The Generators menu offers it with a count.
- **UUID v4:** 1 to 100 UUIDs, lowercase or uppercase, with or without dashes. Copied to the clipboard.
- **Hashes:** MD5, SHA-1, SHA-256 or SHA-512 of the selection, or all four at once. Output is hex over UTF-8 text.
- **Generators** (one menu):
  - _Random string_: length and character set (letters and digits, letters, digits, or hex).
  - _Password_: length and character types. At least one character of each chosen type is guaranteed.
  - _Lorem Ipsum_: a number of words.
  - _Sample JSON_: field spec such as `id:int, name:string, active:bool, created:date`. Types: `int`, `float`, `string`, `bool`, `date`, `uuid`.
  - _SQL INSERT from JSON_: uses the selected JSON array (or asks for one) and a table name. Strings are quoted and escaped, `null` becomes `NULL`, booleans become `TRUE`/`FALSE`.

## Developer Utilities

### JWT Decoder

Decodes a token from the selection or an input box. The output shows notes, header, payload, time claims in UTC, and the raw signature.

> **The signature is not verified.** Anyone can create a token with any claims. Use this tool to read tokens, not to decide whether they are valid.

Notes flag expired tokens, tokens not yet valid, and tokens with `alg: none`.

To check the signature, choose _Verify with a secret (HMAC)_ and type the secret. It works for HS256, HS384 and HS512 only. The secret is used for that one check and is not saved. RSA and ECDSA tokens need their public key, which this tool does not support.

### Developer Utilities (menu)

- **Cron helper:** enter a 5-field expression. Shows a plain-English summary and the next five run times in local time. Supports `*`, lists, ranges and steps. Day-of-month and day-of-week combine with OR when both are set, as in standard cron.
- **Unix permissions:** enter an octal mode (`755`) to get the symbolic form, or a symbolic mode (`rwxr-xr-x`) to get the octal form.
- **Colour converter:** HEX (3 or 6 digits) to RGB and HSL.
- **SQL formatter:** puts clauses (`SELECT`, `FROM`, `WHERE`, joins and others) on their own lines and upper-cases keywords. Works on simple statements. It is not a full SQL parser.

### References (menu)

- **XML: format and validate:** indents well-formed XML and reports mismatched or unclosed tags.
- **Markdown preview:** opens the selection or document in VS Code's Markdown preview.
- **Escape visualiser:** shows each character with its code point and escaped form.
- **HTTP status codes** and **MIME types:** reference lists with short descriptions.

## Dev Flow and Secret Guard

Open **Dev Flow** in the Dev Tool side bar (command _Dev Tool: Open Dev Flow_). It needs a GitHub or GitLab repository with an `origin` remote, a token for that server and, for tickets, the Jira settings. Save tokens with _Dev Tool: Set Service Token_; the same tokens and `devtool.jira.url` / `devtool.jira.email` are used by the chat tools.

**GitHub or GitLab.** The switch at the top of the view (`devtool.flow.provider`) is **Auto** by default: it reads `origin`, and recognises github.com and the GitLab server in `devtool.gitlab.url` (empty means `https://gitlab.com`), including nested groups. The GitLab token is only sent to that server, so for your own GitLab set the address first, and use the same host name in `origin` (an SSH alias is not recognised). Choosing GitHub or GitLab saves the setting in the workspace (`.vscode/settings.json`). On GitLab, read pull request as merge request and CI as pipeline below.

The view shows, for the current branch: the Jira ticket parsed from the branch name (`feature-SVDEV-63` gives SVDEV-63), the pull request with each CI job, its mergeable and review state, commits ahead of and behind `origin/develop`, the last CI run, and the promotion chain `develop > qa > staging > release > master` with how many commits each step still has to promote. State is always shown as an icon plus a word.

Actions (each shows what it will do and asks first):

- **New ticket + branch** creates a Jira Story, Bug or Task, fetches `develop` and runs `git switch -c feature-<KEY>-<n>` from `origin/develop`.
- **Commit** builds `<KEY>-<n> #comment <summary>`, adds a `Co-Authored-By` trailer when `devtool.flow.coAuthor` is set, and refuses on `master`, `develop`, `qa`, `staging` and `release`.
- **Open PR** pushes the feature branch and opens a pull request into `develop` titled `<KEY>: <summary>`, with the commits, a how-tested line and the Jira link. Pushing a protected branch is refused.
- **Comment PR link on Jira** and **Transition ticket** (the transitions are read from Jira, because their ids differ per project).

There are no merge or promotion buttons: merge and promote on GitHub or GitLab.

**Status bar:** off by default. Enable `devtool.flow.statusBar` (or open the view) to see the ticket key and PR/CI state, refreshed every `devtool.flow.pollSeconds` (default 60), paused while the window is unfocused, with backoff after errors.

**Secret Guard:** _Dev Tool: Scan Staged Changes for Secrets_ and _Scan Working Tree for Secrets_ put findings in the Problems panel with the secret masked. Commit and Open PR scan their text and block on high-severity findings; you can override explicitly. To allow a line add `devtool:allow-secret` on it or the line above. To allow more, create `.devtool/secret-allow.json`:

```json
{ "paths": ["docs/**"], "rules": ["pii-email"], "fingerprints": ["1a2b3c4d"] }
```

The fingerprint is shown in each finding. Lines over 20,000 characters and files over 1 MB are skipped.

## API Client

An HTTP client that runs entirely on your machine. Open it from **Dev Tool: API Client - New Request**, from **API Client** in the Tools view (Developer Utilities), or by running **Import cURL from Clipboard**.

- **Request:** choose the method, type the URL and fill the tabs. _Params_ are added to the URL and percent-encoded. _Body_ can be raw text, JSON (checked as you type), form-urlencoded, multipart (text fields and files) or a file. _Auth_ offers Bearer, Basic and API key (header or query). Ctrl+Enter sends.
- **Environments and variables:** use `{{name}}` anywhere. Pick an environment (for example dev or staging) at the top of the side list and press **Edit** to manage variables. Mark a variable **Secret** to keep its value in VS Code secret storage, never in settings, history or the collection file. Values can refer to other variables. Write `\{{name}}` for a literal `{{name}}`. Built-ins: `{{$uuid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`. A missing variable stops the send with a message that lists every missing name.
- **Before it is sent:** the line under the URL shows the final address with secret values hidden. A warning appears when a secret variable would go over plain http. Nothing is sent until you press Send (or run **Send Request** from a `.http` file).
- **Settings tab:** timeout, follow redirects (up to 10, and credentials are dropped when a redirect leaves the original site) and **Verify TLS certificates**. Turning verification off is per request, shows a warning banner, and is carried into generated code.
- **Response:** a status chip with an icon and a word (never colour alone), time and size. Bodies over 5 MB are cut off and marked _Truncated_. Views: JSON tree, formatted or raw JSON, pretty or raw HTML and XML, image preview, hex preview for binary. Tabs show headers, cookies and a timing breakdown (DNS, connect, TLS, wait, download, where available). **Save response** writes the bytes to a file. **Open in Toolbox** opens JSON in the Toolbox JSON view. HTML is always shown as text and never run.
- **Import and copy:** **Import cURL** reads `-X -H -d --data-raw --data-binary --data-urlencode --json -F -u -k -L -G -I -A -e -b -m`, quotes, `
  Dev Tool stores only your favourites and recently used tools, in VS Code's global state on your machine. It has no settings to configure.

## Troubleshooting

- **Nothing happens when I click a tool:** open **View → Output** and choose _Dev Tool_ or _Extension Host_ in the list. Errors appear there.
- **A shortcut does nothing:** check that another extension does not use the same key (Keyboard Shortcuts editor, search for the key).
- **Markdown preview is missing:** Dev Tool uses VS Code's built-in Markdown extension. Check that it is enabled.
  ...'` strings and line continuations. **Copy code** generates cURL, JavaScript fetch, axios, Python requests, PowerShell Invoke-RestMethod or C# HttpClient. The code contains your resolved values, including secrets, so do not share it.
- **Collections and history:** **Save** stores a request in the side list, in folders. **Export** and **Import** use a JSON file (up to 5 MB, validated). History keeps the last 50 sent requests with status and time but without credentials or response bodies. Literal credentials in a request are not saved; use a secret variable.
- **.http and .rest files:** requests are separated by `###`. Each has `METHOD url`, header lines, a blank line and a body. `@name = value` defines a file variable, `# comment` lines are ignored, `< ./file` sends a file as the body, and a line starting with `?` or `&` continues the URL. A **Send Request** CodeLens appears above each request, or run **Dev Tool: API Client - Send Request in This File**. If the request uses variables you confirm the resolved address first.
- **Settings:** `devtool.http.storage` chooses global storage (default) or `.devtool/http/collections.json` in the workspace as readable JSON. `devtool.http.allowMetadataAddresses` (off by default, machine scope) lets requests reach link-local and cloud metadata addresses such as 169.254.169.254.

## Settings and data

Settings are under **Settings → Extensions → Dev Tool** (all start with `devtool.`). Favourites, recent tools, recipes, saved connections and API Client collections are kept in VS Code's global state on your machine. Tokens, API keys, database passwords and secret variables are kept in VS Code secret storage. See [PRIVACY.md](../PRIVACY.md).

## Troubleshooting

- **Nothing happens when I click a tool:** open **View → Output** and choose _Dev Tool_ or _Extension Host_ in the list. Errors appear there.
- **A shortcut does nothing:** check that another extension does not use the same key (Keyboard Shortcuts editor, search for the key).
- **Markdown preview is missing:** Dev Tool uses VS Code's built-in Markdown extension. Check that it is enabled.

## Timeouts, limits and workflow rules

Change these in **Settings** (search for `devtool`). A change applies without reloading; a value that cannot be used gives a warning and the default is used.

| Setting | Default | What it does |
|---|---|---|
| `devtool.claude.folder` | empty | Claude Code's folder, for **History**, `/` suggestions and the Claude folder page. Empty uses `CLAUDE_CONFIG_DIR`, else `~/.claude`. |
| `devtool.ai.quietSeconds` | `30` | Seconds of silence before Dev Chat says the agent has not answered. 0 turns the notice off. |
| `devtool.ai.runTimeoutSeconds` | `0` | Seconds after which Dev Chat stops a run. 0 means no limit. |
| `devtool.ai.checkTimeoutSeconds` | `15` | Seconds to wait when checking that an agent works. |
| `devtool.ai.maxAttachmentCharacters` | `20000` | Characters kept from each thing attached to a request (the end is kept). |
| `devtool.tools.commandTimeoutSeconds` | `60` | Seconds an agent's SSH or database command may run. |
| `devtool.tools.requestTimeoutSeconds` | `30` | Seconds to wait for GitHub, GitLab or Jira when an agent asks. |
| `devtool.flow.requestTimeoutSeconds` | `20` | Seconds Dev Flow waits for GitHub, GitLab or Jira. |
| `devtool.flow.gitTimeoutSeconds` | `120` | Seconds Dev Flow lets a git command run. |
| `devtool.http.timeoutSeconds` | `30` | Timeout for a new request in the API Client. Each request can change its own. |
| `devtool.http.maxResponseMB` | `5` | Largest response the API Client reads, in megabytes. |
| `devtool.terminal.maxOutputCharacters` | `40000` | Characters of output kept for each watched command. |
| `devtool.terminal.maxRuns` | `20` | Commands remembered for each terminal. |
| `devtool.index.maxFiles` | `6000` | Most files the code index reads. |
| `devtool.index.maxFileKB` | `400` | Files larger than this, in kilobytes, are left out of the code index. |
| `devtool.flow.protectedBranches` | `["master","develop","qa","staging","release"]` | Branches Dev Flow will not commit to or push. The base branch is always one of them. |
| `devtool.flow.baseBranch` | `"develop"` | Branch that new feature branches start from and pull requests go into. |
| `devtool.flow.promotionChain` | `["develop","qa","staging","release","master"]` | Branches in promotion order, each promoted into the next. Empty turns promotion off. |
| `devtool.flow.branchFormat` | `"feature-{key}"` | Name of a new ticket branch. Must end with {key}. |
| `devtool.flow.commitFormat` | `"{key} #comment {summary}"` | First line of a commit. Must contain {key} and {summary}. |

Token hiding and the read-only guard on database queries are not affected by any setting.
