# Offline Accuracy, Stress & Hook Latency Benchmarks

CtxLatch ships three reproducible offline benchmark suites:

1. **Accuracy Corpus (`npm run bench` — `scripts/ecosystem-bench.mjs`)**:
   - 10 benign multi-host fixtures (`@scope/pkg`, emails, fenced code blocks, valid links) -> target **0/10 FP**.
   - 10 instruction-rot fixtures (`C001` dead links, `C002` Antigravity array `globs`) -> target **10/10 TP**.
2. **Enterprise Stress & MCP Fuzz (`npm run bench:stress` — `scripts/stress-benchmark.mjs`)**:
   - 100 rules + 50 skills + 25 MCP servers + 3 MB oversized file + spaces/`#`/CJK paths.
   - Path-traversal rejection, SHA-256 backup tamper rejection, and live `dist/mcp-server.mjs` split-chunk `Content-Length` framing & malformed-JSON recovery fuzzing (36 RPCs).
3. **End-to-End Hook Latency (`npm run bench:hook` — `scripts/bench-hook.mjs`)**:
   - Measures real child-process `scripts/hook.mjs` latency across Antigravity, Claude Code, and Cursor (healthy 0-token `{}` and rot-warning paths).

## Reproduce Locally

```bash
npm run bench
npm run bench:stress
npm run bench:hook
```

## Reference Results (Node v24.12.0, Windows x64)

| Suite | Metric | Measured Result |
| :--- | :--- | :--- |
| **Accuracy Corpus** | Benign false-positive rate | `0/10 (0.0%)` |
| **Accuracy Corpus** | Instruction-rot true-positive rate | `10/10 (100.0%)` |
| **Enterprise Monorepo Stress** | 100 rules + 50 skills + 25 MCPs + 3 MB file | `372.6 ms` total CLI time |
| **Live MCP Server Fuzz** | 36 split-chunk & malformed-JSON RPCs | `405.6 ms` (`36/36` pass, `0` crashes) |
| **SessionStart Hook Latency** | Antigravity / Claude Code / Cursor (including Node startup) | `p50 = 160.7–200.0 ms`, `p95 = 166.2–227.1 ms` |
| **Bundled MCP App HTML** | Self-contained `ui://ctxlatch/panel.html` | `476.4 KB` (`0` external `<script src>`, CSP-safe) |
