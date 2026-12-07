<div align="center">

<img src="assets/logo.svg" alt="CtxLatch logo" width="88" height="88" />

# CtxLatch (`ctxlatch`)

**Profile Turn-0 context token costs, catch broken rule/skill file links, and switch workspace MCP profiles safely across Antigravity, Claude Code, Cursor, and Codex.**

| Host | CtxLatch support |
| :--- | :--- |
| Antigravity | Turn-0 X-Ray, interactive `ui://` side-pane switchboard, workspace slimming & profiles, silent `SessionStart` hook |
| Claude Code | Turn-0 X-Ray, workspace `.mcp.json` profiles & rule slimming, silent `SessionStart` hook |
| Cursor | Turn-0 X-Ray, `.cursor/mcp.json` profiles & `.mdc` progressive slimming, silent `sessionStart` hook |
| Codex / Copilot | Turn-0 X-Ray for `AGENTS.md`, `~/.codex/config.toml`, and `.github/copilot-instructions.md` |

[Already using `ccusage`, `rtk`, or `SafeLatch`? See how CtxLatch complements them.](COMPARISONS.md)

[![CI](https://github.com/safelatch-dev/ctxlatch/actions/workflows/ci.yml/badge.svg)](https://github.com/safelatch-dev/ctxlatch/actions/workflows/ci.yml)
[![CodeQL](https://github.com/safelatch-dev/ctxlatch/actions/workflows/codeql.yml/badge.svg)](https://github.com/safelatch-dev/ctxlatch/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-emerald.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-blue.svg)](package.json)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)

**English** | **[简体中文](README.zh-CN.md)** | **[Tool Comparisons](COMPARISONS.md)**

</div>

## Quickstart

**1. Measure your Turn-0 startup context tax and broken rule links without installing hooks (100% offline, zero API keys).**

```bash
npx -y ctxlatch@0.1.0 xray
```

**2. Install the Antigravity plugin (includes the interactive `ui://` Context Switchboard side pane).**

```bash
# Antigravity CLI
agy plugin install https://github.com/safelatch-dev/ctxlatch

# Antigravity Desktop / Node.js (never overwrites ~/.gemini/config/config.json)
npx -y ctxlatch@0.1.0 install
```

<div align="center">
  <img src="assets/demo.svg" alt="CtxLatch terminal demo showing Turn-0 X-Ray, workspace profile switch, and SHA-256 undo" width="820" />
</div>

**3. Optional: Register the silent-when-healthy `SessionStart` hook for Claude Code or Cursor** (preserves all existing hooks including `SafeLatch` and `cc-safety-net`):

```bash
npx -y ctxlatch@0.1.0 install --host claude-code
npx -y ctxlatch@0.1.0 install --host cursor
# Or install across Antigravity + Claude Code + Cursor together:
npx -y ctxlatch@0.1.0 install --host all
```

Remove only CtxLatch entries cleanly anytime with `npx -y ctxlatch@0.1.0 uninstall --host <host>`.

[Offline accuracy & latency benchmarks](docs/benchmarks.md)

---

## What CtxLatch covers

`ccusage` reports yesterday's token bill after you already spent it, and `rtk` compresses runtime CLI stdout. Neither addresses **Turn-0 startup context bloat** (30k–60k tokens silently consumed by eager MCP tool schemas and bloated `always_on` rules before you type a word) or **instruction rot** (stale file links in `AGENTS.md`/`CLAUDE.md` pointing to deleted files).

CtxLatch ships with **zero runtime dependencies**, **zero network calls**, and **zero subprocess calls** in its default CLI, MCP server, and hook bundles. It practices what it preaches: **`0` always-on rule tokens**, **`0` `SessionStart` hook tokens when healthy**, and **2 lazy model-facing MCP tools**.

![CtxLatch 3-layer flow from 4+1 host discovery through Turn-0 X-Ray and reversible workspace control to interactive side-pane and SARIF CI](assets/context-flow.svg)

### 1. Turn-0 Context X-Ray & Zero-FP Instruction-Rot Linter (`xray` / `probe`)

- **Dual-Track Scoring (0 False Positives on Valid Defaults)**: Separates structural **Health** defects (`C001` broken local file links outside code fences, `C002` malformed JSONC/YAML frontmatter or Antigravity array `globs`, `C003` duplicate always-on rule injection, `C004` explicit budget breach) from advisory **Context Diet** savings (`C101`–`C104`). Scoped npm packages (`@scope/pkg`), emails, CSS `@rules`, and placeholders are automatically exempted.
- **Offline-First Schema Sizing + Opt-In `--probe`**: Default `ctxlatch xray` runs in `<300ms` by reading local host schema caches (such as Antigravity's `mcp/<server>/*.json`) plus a built-in benchmark catalog for popular MCP servers. Run `ctxlatch probe` explicitly from the CLI whenever you want a 5s sandboxed `tools/list` measurement of custom local stdio MCP servers cached locally.
- **GitHub Actions + SARIF 2.1.0 (`action.yml`)**: Runs cleanly alongside `safelatch-dev/safelatch` via distinct `sarif-category: ctxlatch`.

```yaml
- uses: safelatch-dev/ctxlatch@v0.1.0
  with:
    path: "."
    fail-on: "high"
    max-tokens: "15000"
    upload-sarif: "true" # requires security-events: write
```

See [CI and Git hook recipes](docs/ci-recipes.md) for PR budget gating and dual `SafeLatch + CtxLatch` workflows.

### 2. Reversible Workspace Profile Switching & Rule Slimming (`profile` / `slim` / `undo`)

- **Workspace-Only Safety Boundary**: Profile switching (`minimal`, `frontend`, `backend`, `full`, or custom profiles in `.agents/ctxlatch.json`) and rule slimming (`always_on` → `model_decision` / `alwaysApply: false` / `globs`) only modify workspace configs—never overwriting global `~/.gemini/config/config.json`.
- **Dry-Run First + SHA-256 Undo**: CLI commands preview changes by default and require `--apply` to write. Every mutation records a SHA-256 content-addressed backup in `~/.ctxlatch/backups/` for instant `ctxlatch undo`.

### 3. Interactive `ui://` MCP App Switchboard & Silent `SessionStart` Hook

- **Antigravity Side Pane (`SEP-1865`)**: Ships a single-file self-contained HTML MCP App (`ui://ctxlatch/panel.html`, bundled at build time) accessible from the side pane `"+"` menu and left sidebar. Write actions (`ctxlatch_app_*`) declare `visibility: ["app"]`—completely hidden from LLM models and invocable only by human clicks. Clicking any finding opens the exact file via `com.google.antigravity/toggle-aux-pane`.
- **0-Token Silent Hook**: Only injects a single `<60`-token warning when workspace rot (`C001`–`C004`) is detected; emits `{}` (`0` tokens) when clean, and never registers `PreToolUse` hooks (zero tool latency and zero conflict with `SafeLatch`). See [Hook & MCP App Protocol Notes](docs/hook-protocol-notes.md).

---

## Comparison

| Capability | `ccusage` | `rtk` / `headroom` | `ruler` / `rulesync` | **CtxLatch (`v0.1.0`)** |
| :--- | :---: | :---: | :---: | :---: |
| **Turn-0 MCP + rule + skill token X-Ray** | Post-hoc spend | Runtime stdout | — | **Yes (4+1 hosts)** |
| **Zero-FP dead-link & frontmatter rot linter + SARIF** | — | — | Partial | **Yes** |
| **Reversible workspace profiles & progressive slimming** | — | — | Copy only | **Yes (SHA-256 undo)** |
| **Interactive `ui://` side-pane switchboard (0 runtime deps)** | — | — | — | **Yes (`SEP-1865`)** |

See [COMPARISONS.md](COMPARISONS.md) for trade-offs and guidance on pairing CtxLatch with `SafeLatch`, `ccusage`, and `rtk`.

---

## Non-Goals

- **Not a runtime stdout compressor**: Pair CtxLatch with `rtk` or `agy-fast` to shrink shell output after Turn 0.
- **Not a security firewall or shell rewind engine**: Pair CtxLatch with sibling [`safelatch-dev/safelatch`](https://github.com/safelatch-dev/safelatch) for offline security audits, shell snapshots, and `PreToolUse` guards.
- **Never phones home or requires LLM API keys**: All token estimation, rule linting, and profile mutations run locally and deterministically.

---

## Rule & Configuration Reference

<details>
<summary><strong>Diagnostic Rules (<code>C001</code>–<code>C004</code> Health Track &amp; <code>C101</code>–<code>C104</code> Diet Track)</strong></summary>

| Rule ID | Track | Severity | Description |
| :--- | :--- | :--- | :--- |
| `C001` | Health | `high` | Broken local file reference outside code fences in workspace rules/skills (exempts `@scope/pkg`, emails, placeholders) |
| `C002` | Health | `high` | Malformed MCP JSONC, invalid frontmatter, Antigravity array `globs`, or `SKILL.md` folder/name mismatch |
| `C003` | Health | `medium` | Identical non-trivial always-on rule content injected twice by the same host |
| `C004` | Health | `medium` | Turn-0 startup tokens exceed an explicitly configured `maxStartupTokens` / `--max-tokens` budget |
| `C101` | Diet | `info` | Heavy MCP server (`>= 4,000` Turn-0 tokens) candidate for workspace profile toggling |
| `C102` | Diet | `info` | Large `always_on` rule (`>= 1,200` tokens without `globs`) candidate for progressive loading |
| `C103` | Diet | `info` | Single host loads `> 40` eager MCP tools at Turn 0 |
| `C104` | Diet | `info` | Custom stdio MCP using heuristic estimate (run `ctxlatch probe` for exact cached measurement) |

</details>

<details>
<summary><strong>CLI Commands &amp; MCP Tools</strong></summary>

- `ctxlatch xray [--workspace <dir>] [--workspace-only] [--json|--md|--sarif] [--max-tokens <N>] [--fail-on <level>]`
- `ctxlatch probe [--server <name>] [--timeout <ms>]` *(explicit CLI-only stdio `tools/list` measurement)*
- `ctxlatch profile list` / `ctxlatch profile use <minimal|frontend|backend|full> [--apply]`
- `ctxlatch slim [<file>] [--globs "<pattern>"] [--apply]`
- `ctxlatch undo [<backupId>] [--dry-run] [--list]`
- `ctxlatch install|uninstall --host <antigravity|claude-code|cursor|all>`
- Model-facing MCP tools: `ctxlatch_xray`, `ctxlatch_open` (`aux_pane` + `global` entrypoints). App-only UI tools (`visibility: ["app"]`): `ctxlatch_app_refresh`, `ctxlatch_app_switch_profile`, `ctxlatch_app_slim_rule`, `ctxlatch_app_undo`.

</details>

## Security & License

See [SECURITY.md](SECURITY.md) for the threat model, supply-chain guarantees, and vulnerability reporting. Released under the [MIT License](LICENSE).
