# Changelog

All notable changes to `ctxlatch` are documented in this file.

## [0.1.0] - 2026-12-07

### Added
- **4+1 Multi-Host Discovery & Turn-0 Token X-Ray (`ctxlatch xray`)**: Offline profiling across Antigravity, Claude Code, Cursor, Codex (`~/.codex/config.toml`, `AGENTS.md`), and workspace Copilot instructions, reading Antigravity's on-disk MCP schema cache plus a built-in benchmark catalog.
- **Opt-In CLI Stdio Introspection (`ctxlatch probe`)**: Explicit 5s-timeout sandboxed `initialize` + `tools/list` measurement cached to `~/.ctxlatch/schema-cache.json` while keeping `dist/mcp-server.mjs` and `dist/hook.mjs` 100% zero-subprocess.
- **Zero-FP Dual-Track Doctor (`C001`–`C004` Health + `C101`–`C104` Diet)**: Catches broken workspace file references outside code fences (exempting `@scope/pkg`, emails, placeholders), malformed JSONC/frontmatter, duplicate always-on rules, and optional `--max-tokens` budget breaches, with SARIF 2.1.0 output.
- **Workspace Profile Switcher, Rule Slimmer & SHA-256 Undo (`profile` / `slim` / `undo`)**: Dry-run by default; `--apply` writes strictly inside the workspace with automatic content-addressed backups.
- **Interactive Antigravity `ui://` MCP App Switchboard (`SEP-1865`)**: Single-file self-contained HTML side pane (`aux_pane` + `global` entrypoints), adaptive host theme variables, `fileView` jump links, and model-hidden `visibility: ["app"]` controls.
- **Silent-When-Healthy `SessionStart` Hook & Non-Destructive Installer (`--host antigravity|claude-code|cursor|all`)**.
- **Composite GitHub Action (`action.yml`)** with `sarif-category: ctxlatch` for parallel execution alongside `SafeLatch`.
