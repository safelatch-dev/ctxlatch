# Tool Comparisons & Coexistence Guide

CtxLatch is designed to complement—not replace—existing spend trackers, runtime output compressors, static rule copiers, and security guards.

## 1. CtxLatch vs. `ccusage`

- **What `ccusage` does well**: Tracks historical token spend and daily/monthly API bills across local coding-agent session logs (`19k+` stars).
- **Where CtxLatch fits**: `ccusage` tells you what you *already spent* yesterday. CtxLatch diagnoses **Turn-0 startup context tax** *before* you type your first prompt—pinpointing which MCP server schemas and `always_on` rules consume 30k–60k tokens on every turn—and lets you slim or toggle them safely per workspace.
- **Coexistence**: Run `ctxlatch xray` to cut Turn-0 bloat, then watch your daily spend drop in `ccusage`.

## 2. CtxLatch vs. `rtk` / `headroom`

- **What `rtk` and `headroom` do well**: Compress verbose runtime shell outputs (`git`, `pytest`, `npm`, JSON logs) during active coding loops.
- **Where CtxLatch fits**: Runtime output compressors do not inspect MCP tool schemas, `AGENTS.md`/`CLAUDE.md`/`.cursor/rules` dead links, frontmatter bugs (`globs` YAML arrays), or workspace MCP profile switching.
- **Coexistence**: Use CtxLatch for **pre-turn hygiene & workspace profiles**, and `rtk`/`headroom` for **mid-turn stdout compression**.

## 3. CtxLatch vs. `ruler` / `rulesync`

- **What `ruler` / `rulesync` do well**: Propagate a single Markdown rule file to multiple agent directories.
- **Where CtxLatch fits**: Blindly copying a 4,000-token rule file to three hosts can actually *multiply* Turn-0 bloat and propagate broken file links. CtxLatch profiles token weight, catches dead file references (`C001`) and duplicate injections (`C003`), converts bloated always-on rules into progressive disclosure (`slim`), and switches workspace MCP profiles with SHA-256 undo.

## 4. CtxLatch vs. `SafeLatch` (`safelatch-dev/safelatch`)

Both projects live under `safelatch-dev` and share the same engineering baseline (zero runtime dependencies, zero network calls, SHA-256 verified rollback, and root-level Antigravity manifests):

| Dimension | **SafeLatch** | **CtxLatch** |
| :--- | :--- | :--- |
| **Primary mission** | Security & capability audit, shell-aware file rewind, `PreToolUse` destructive command guard | Turn-0 token budget X-Ray, instruction-rot linter, workspace MCP/rule profile switchboard |
| **Hook events** | `PreToolUse` + `SessionStart` | `SessionStart` only (silent `0` tokens when healthy; zero `PreToolUse` latency) |
| **SARIF category** | `safelatch` | `ctxlatch` |
| **Running together** | 100% compatible locally and in the same GitHub Actions workflow | 100% compatible locally and in the same GitHub Actions workflow |
