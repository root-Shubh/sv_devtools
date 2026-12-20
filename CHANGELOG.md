# Changelog

All notable changes to Dev Tool are listed here. This project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Color tool: pick a colour from a wheel, a gradient square or, with a dropper, from any image (choose, paste or Shift-drag it), with brightness and opacity sliders. The picker replaces the two text boxes and can also set the background to test against.
- **Cron** (was *Cron explainer*) now has a builder: common schedules and a rule for each of the five fields. Pasting an expression fills the builder. The explanation now mentions both day rules when both are set.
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
