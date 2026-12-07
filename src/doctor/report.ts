import { CTXLATCH_VERSION, normalizePosix } from "../config.js";
import type { FindingSeverity, XRayReport } from "../types.js";

function renderBar(value: number, max: number, width = 18): string {
  if (max <= 0 || value <= 0) return ".".repeat(width);
  const filled = Math.max(1, Math.min(width, Math.round((value / max) * width)));
  return "#".repeat(filled) + ".".repeat(width - filled);
}

function fmtNum(n: number): string {
  return n.toLocaleString("en-US");
}

export function formatXRayTable(report: XRayReport): string {
  const lines: string[] = [];
  lines.push(`CtxLatch v${report.version} — Turn-0 Context Budget & Rule-Rot X-Ray`);
  lines.push(`Workspace: ${report.workspaceRoot}${report.workspaceOnly ? " (workspace-only)" : ""}`);
  lines.push(
    `Hosts: ${report.hostsDetected.length > 0 ? report.hostsDetected.join(", ") : "none detected"}` +
      (report.activeProfile ? ` | Active Profile: ${report.activeProfile}` : ""),
  );
  lines.push("");

  lines.push(
    `Turn-0 Startup Tax : ${fmtNum(report.totals.turn0Tokens)} tokens` +
      ` (MCP ${fmtNum(report.totals.mcpTokens)} | Rules ${fmtNum(report.totals.rulesTokens)} | Skills meta ${fmtNum(report.totals.skillsTurn0Tokens)})`,
  );
  lines.push(
    `Reclaimable Budget : -${fmtNum(report.totals.reclaimableTokens)} tokens/turn (-${report.totals.reclaimablePercent}%)` +
      ` | Deferred (progressive): ${fmtNum(report.totals.deferredTokens)} tokens`,
  );
  lines.push(
    `Context Health     : ${report.health.score}/100 (Grade ${report.health.grade})` +
      ` | Issues: ${report.health.highCount} high, ${report.health.mediumCount} med | Diet tips: ${report.health.dietTipsCount}`,
  );
  lines.push("");

  if (report.byHost.length > 0) {
    lines.push("By Host:");
    const maxHostTok = Math.max(...report.byHost.map((h) => h.turn0Tokens), 1);
    for (const h of report.byHost) {
      const bar = renderBar(h.turn0Tokens, maxHostTok, 16);
      lines.push(
        `  ${h.host.padEnd(12)} [${bar}] ${fmtNum(h.turn0Tokens).padStart(7)} tok` +
          `  (${h.mcpServersCount} mcp / ${h.eagerToolCount} eager tools, ${h.rulesCount} rules, ${h.skillsCount} skills)`,
      );
    }
    lines.push("");
  }

  const top = report.leaderboard.filter((e) => e.turn0Tokens > 0).slice(0, 10);
  if (top.length > 0) {
    lines.push("Top Turn-0 Consumers:");
    const maxItemTok = Math.max(...top.map((t) => t.turn0Tokens), 1);
    for (const entry of top) {
      const bar = renderBar(entry.turn0Tokens, maxItemTok, 14);
      const tag = `[${entry.host}/${entry.scope}]`;
      const src = entry.kind === "mcp-server" ? ` (${entry.tokenSource})` : "";
      lines.push(
        `  ${fmtNum(entry.turn0Tokens).padStart(7)} tok [${bar}] ${entry.label} ${tag}${src}`,
      );
    }
    lines.push("");
  }

  const healthFindings = report.findings.filter((f) => f.track === "health");
  if (healthFindings.length > 0) {
    lines.push("Health Findings (Instruction Rot & Config Errors):");
    for (const f of healthFindings) {
      const loc = f.line ? `${f.relFile}:${f.line}` : f.relFile;
      lines.push(`  [${f.ruleId}] (${f.severity.toUpperCase()}) ${loc} — ${f.message}`);
      if (f.suggestion) lines.push(`         -> ${f.suggestion}`);
    }
    lines.push("");
  } else {
    lines.push("Health Findings: 0 structural issues detected (clean config).");
    lines.push("");
  }

  const dietFindings = report.findings.filter((f) => f.track === "diet").slice(0, 8);
  if (dietFindings.length > 0) {
    lines.push("Context Diet Opportunities:");
    for (const f of dietFindings) {
      const save = f.reclaimableTokens ? ` [save ~${fmtNum(f.reclaimableTokens)} tok]` : "";
      lines.push(`  [${f.ruleId}] ${f.message}${save}`);
      if (f.suggestion) lines.push(`         -> ${f.suggestion}`);
    }
  }

  return lines.join("\n");
}

export function formatXRayMarkdown(report: XRayReport): string {
  const lines: string[] = [];
  lines.push(`## CtxLatch Context Budget & Rule-Rot X-Ray (v${report.version})`);
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| :--- | :--- |");
  lines.push(`| **Turn-0 Startup Context** | **${fmtNum(report.totals.turn0Tokens)} tokens** (MCP: ${fmtNum(report.totals.mcpTokens)}, Rules: ${fmtNum(report.totals.rulesTokens)}, Skills meta: ${fmtNum(report.totals.skillsTurn0Tokens)}) |`);
  lines.push(`| **Reclaimable Savings** | **-${fmtNum(report.totals.reclaimableTokens)} tokens/turn (-${report.totals.reclaimablePercent}%)** |`);
  lines.push(`| **Context Health** | **${report.health.score}/100 (Grade ${report.health.grade})** — ${report.health.highCount} high, ${report.health.mediumCount} medium |`);
  lines.push(`| **Hosts Detected** | ${report.hostsDetected.join(", ") || "none"} |`);
  lines.push("");

  const top = report.leaderboard.filter((e) => e.turn0Tokens > 0).slice(0, 8);
  if (top.length > 0) {
    lines.push("### Top Turn-0 Token Consumers");
    lines.push("| Item | Host | Scope | Mode | Turn-0 Tokens | Source |");
    lines.push("| :--- | :--- | :--- | :--- | ---: | :--- |");
    for (const e of top) {
      lines.push(`| \`${e.label}\` | ${e.host} | ${e.scope} | ${e.loadMode} | ${fmtNum(e.turn0Tokens)} | ${e.tokenSource} |`);
    }
    lines.push("");
  }

  const healthFindings = report.findings.filter((f) => f.track === "health");
  if (healthFindings.length > 0) {
    lines.push("### Instruction-Rot & Config Findings");
    for (const f of healthFindings) {
      const loc = f.line ? `\`${f.relFile}:${f.line}\`` : `\`${f.relFile}\``;
      lines.push(`- **${f.ruleId}** (${f.severity}) ${loc}: ${f.message}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function sarifLevel(sev: FindingSeverity): "error" | "warning" | "note" {
  if (sev === "high") return "error";
  if (sev === "medium") return "warning";
  return "note";
}

export function formatXRaySarif(report: XRayReport): string {
  const ruleDescriptions: Record<string, string> = {
    C001: "Broken local file reference in workspace rule or skill",
    C002: "Malformed config JSONC or YAML frontmatter",
    C003: "Duplicate always-on rule injected twice by the same host",
    C004: "Turn-0 startup context exceeds configured token budget",
    C101: "Heavy MCP server schema loaded eagerly at Turn 0",
    C102: "Large always-on rule without path globs",
    C103: "Excessive eager MCP tool count at Turn 0",
    C104: "Custom stdio MCP using heuristic token estimate",
  };

  const healthFindings = report.findings.filter((f) => f.track === "health");
  const usedRuleIds = Array.from(new Set(healthFindings.map((f) => f.ruleId)));

  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "CtxLatch",
            version: CTXLATCH_VERSION,
            informationUri: "https://github.com/safelatch-dev/ctxlatch",
            rules: usedRuleIds.map((id) => ({
              id,
              shortDescription: { text: ruleDescriptions[id] ?? id },
              helpUri: "https://github.com/safelatch-dev/ctxlatch#rule--configuration-reference",
            })),
          },
        },
        results: healthFindings.map((f) => ({
          ruleId: f.ruleId,
          level: sarifLevel(f.severity),
          message: { text: f.message + (f.suggestion ? ` ${f.suggestion}` : "") },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: normalizePosix(f.relFile || "."),
                },
                region: {
                  startLine: Math.max(1, f.line ?? 1),
                },
              },
            },
          ],
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2) + "\n";
}

export function shouldFailOn(report: XRayReport, failOn: string): boolean {
  const level = failOn.trim().toLowerCase();
  if (!level || level === "none") return false;
  const rank: Record<string, number> = { high: 3, medium: 2, low: 1, info: 0 };
  const threshold = rank[level] ?? 3;
  return report.findings.some((f) => f.track === "health" && (rank[f.severity] ?? 0) >= threshold);
}
