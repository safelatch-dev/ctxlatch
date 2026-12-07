# CI & Git Hook Recipes

## 1. GitHub Actions: Parallel `SafeLatch` + `CtxLatch` Workflow

Because `CtxLatch` defaults to `sarif-category: ctxlatch` and `SafeLatch` defaults to `sarif-category: safelatch`, both actions upload cleanly to GitHub Code Scanning in the same workflow:

```yaml
name: Agent Hygiene & Security
on: [pull_request]

permissions:
  contents: read
  security-events: write

jobs:
  agent-checks:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4

      - name: Context budget & rule-rot check
        uses: safelatch-dev/ctxlatch@v0.1.0
        with:
          path: "."
          fail-on: "high"
          max-tokens: "15000"
          upload-sarif: "true"

      - name: Plugin & MCP security audit
        uses: safelatch-dev/safelatch@v0.3.2
        with:
          path: "."
          fail-on: "high"
          upload-sarif: "true"
```

## 2. Local Pre-Commit Hook (Catch Broken `AGENTS.md` / `CLAUDE.md` Links Before Pushing)

```bash
npx -y ctxlatch@0.1.0 xray --workspace . --workspace-only --fail-on high
```
