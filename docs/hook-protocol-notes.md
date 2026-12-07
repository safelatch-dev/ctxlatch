# Hook & MCP App Protocol Notes

This note documents empirical host behaviors verified when building CtxLatch across Antigravity, Claude Code, and Cursor.

## 1. Why CtxLatch Never Registers `PreToolUse` Hooks

Context profiling and rule-rot checks only depend on workspace configuration files—not per-tool execution. Skipping `PreToolUse` keeps runtime tool-call overhead at **0ms** and guarantees zero interaction with `SafeLatch`, `cc-safety-net`, or native approval flows.

## 2. Zero-Token Silence on `SessionStart`

When `ctxlatch` detects zero health-track findings (`C001`–`C004`), the hook prints `{}` (0 injected tokens). Only when workspace rules contain broken file links, malformed frontmatter, duplicate always-on rules, or exceed an explicit `maxStartupTokens` budget does it emit a single `<60`-token notice formatted per host:
- **Antigravity**: `{"systemMessage": "..."}`
- **Claude Code**: `{"hookSpecificOutput": {"hookEventName": "SessionStart", "additionalContext": "..."}}`
- **Cursor**: `{"additional_context": "..."}`

## 3. MCP Apps (`SEP-1865`) Permission Isolation

In `dist/mcp-server.mjs`, `ctxlatch_xray` and `ctxlatch_open` expose read-only context views (and `aux_pane` + `global` entrypoints in Antigravity). All workspace write helpers (`ctxlatch_app_switch_profile`, `ctxlatch_app_slim_rule`, `ctxlatch_app_undo`) declare `_meta.ui.visibility: ["app"]`:
- Models never see those tools in their tool schema prompt (saving Turn-0 tokens and eliminating autonomous accidental mutations).
- Only explicit human button clicks inside the isolated `ui://ctxlatch/panel.html` iframe can invoke them via `app.callServerTool()`.
- In Antigravity `global` sidebar views (where no active conversation exists), `app.getHostCapabilities()` omits `message` and `updateModelContext`, so conversation-bound buttons hide automatically.
