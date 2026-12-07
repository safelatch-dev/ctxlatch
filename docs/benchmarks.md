# Offline Accuracy & Latency Benchmarks

CtxLatch ships with a reproducible offline benchmark suite (`scripts/ecosystem-bench.mjs`) testing:

1. **Benign Corpus (10 multi-host fixtures)**: Valid `AGENTS.md` / `.mcp.json` setups containing `@scope/pkg` npm names, email addresses, fenced code blocks referencing example paths, and valid relative Markdown links. Target: **0/10 false positives (0.0% FP)**.
2. **Instruction-Rot Corpus (10 fixtures)**: Broken relative workspace file references (`C001`) and malformed Antigravity array `globs` frontmatter (`C002`). Target: **10/10 true positives (100.0% TP)**.

## Reproduce Locally

```bash
npm run bench
```

## Reference Results (Node 24, Windows x64)

- **Benign False-Positive Rate**: `0/10 (0.0%)`
- **Instruction-Rot True-Positive Rate**: `10/10 (100.0%)`
- **End-to-End CLI Process Latency (`node dist/cli.mjs xray --workspace-only --json`)**: `p50 = 151.8 ms`, `p95 = 176.6 ms` (including Node.js process startup)
