# Security Policy

## Supply-Chain & Runtime Guarantees

1. **Zero Runtime Dependencies**: `package.json` ships with no runtime `"dependencies"`. All CLI, hook, and MCP server code is bundled via `esbuild` from TypeScript source into `dist/*.mjs`. The interactive `ui://` MCP App HTML is compiled and inlined at build time.
2. **Zero Network Calls**: CtxLatch never makes outbound HTTP/WebSocket connections, collects telemetry, or requests LLM API keys.
3. **Zero Subprocesses in Runtime Bundles**: `dist/mcp-server.mjs` and `dist/hook.mjs` contain zero `child_process` imports. Only the explicit CLI command `ctxlatch probe` spawns user-configured local stdio MCP servers with a strict timeout when manually requested by the user.
4. **App-Only Write Isolation (`SEP-1865`)**: Every mutating tool used by the interactive side-pane (`ctxlatch_app_*`) declares `_meta.ui.visibility: ["app"]`, hiding it completely from LLM models so mutations require an explicit human click or CLI `--apply` flag.
5. **Workspace-Scoped Mutations + SHA-256 Integrity**: Profile switching and rule slimming refuse to modify files outside the active workspace root, never overwrite `~/.gemini/config/config.json`, and verify SHA-256 digests before restoring any backup via `ctxlatch undo`.
6. **SHA-Pinned CI/CD**: All GitHub Actions workflow dependencies are pinned to full 40-character commit SHAs.

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories on `https://github.com/safelatch-dev/ctxlatch/security/advisories` rather than opening a public issue.
