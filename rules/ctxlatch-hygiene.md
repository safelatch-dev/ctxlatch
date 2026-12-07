---
trigger: model_decision
description: Use when the user asks about Turn-0 token budget, context bloat, MCP schema size, broken links in AGENTS.md/CLAUDE.md/rules/skills, or workspace MCP/rule profiles.
---

# CtxLatch Context Hygiene

- Call `ctxlatch_xray` for a read-only Turn-0 token breakdown, instruction-rot findings (`C001`–`C004`), and slimming opportunities (`C101`–`C104`).
- Call `ctxlatch_open` to launch the interactive CtxLatch Switchboard in the Antigravity side pane.
- Never overwrite global `~/.gemini/config/config.json`; keep profile switching and rule slimming scoped to workspace files with automatic SHA-256 backups (`ctxlatch undo`).
