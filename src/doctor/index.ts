import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CTXLATCH_VERSION,
  loadCtxLatchConfig,
  normalizePosix,
  resolveDataDir,
  resolveHomeDir,
} from "../config.js";
import { discoverAll, type DiscoverOptions } from "../discover/index.js";
import type {
  DiscoveredRuleOrSkill,
  Finding,
  FindingSeverity,
  HealthGrade,
  HostBreakdown,
  HostId,
  LeaderboardEntry,
  XRayReport,
} from "../types.js";

const PENALTY: Record<FindingSeverity, number> = {
  high: 20,
  medium: 10,
  low: 5,
  info: 0,
};

const KNOWN_PATH_PREFIXES = [
  "src/",
  "lib/",
  "app/",
  "packages/",
  "apps/",
  "docs/",
  "scripts/",
  "test/",
  "tests/",
  "rules/",
  "skills/",
  "assets/",
  "config/",
  ".agents/",
  ".claude/",
  ".cursor/",
  ".github/",
  "./",
  "../",
];

const PLACEHOLDER_RE = /<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\}|\*|\bexample\b|\bfoo\b|\bbar\b|\bpath\/to\b/i;

export interface XRayOptions extends DiscoverOptions {
  maxStartupTokens?: number;
}

function stripFencedCodeAndInlineCode(markdown: string): Array<{ text: string; line: number }> {
  const lines = markdown.split(/\r?\n/);
  const result: Array<{ text: string; line: number }> = [];
  let inFence = false;
  let fenceChar = "";

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1]![0]!;
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;
    // Remove inline code spans (`...`) so code examples like `@scope/pkg` or `src/example.ts` do not trigger false positives.
    const cleaned = raw.replace(/`[^`]*`/g, " ");
    result.push({ text: cleaned, line: i + 1 });
  }

  return result;
}

function isPlaceholderPath(candidate: string): boolean {
  if (!candidate || candidate.length > 220) return true;
  if (PLACEHOLDER_RE.test(candidate)) return true;
  if (/^[a-z]+:\/\//i.test(candidate) && !candidate.toLowerCase().startsWith("file://")) return true;
  if (candidate.startsWith("#") || candidate.startsWith("mailto:")) return true;
  return false;
}

function resolveCandidateFile(
  rawRef: string,
  sourceFile: string,
  workspaceRoot: string,
): string | undefined {
  let clean = rawRef.trim().replace(/[),.;:!?]+$/, "");
  clean = clean.replace(/#L?\d+(?:-L?\d+)?$/i, "").replace(/#.*$/, "");
  if (!clean || isPlaceholderPath(clean)) return undefined;

  if (clean.toLowerCase().startsWith("file://")) {
    try {
      return fileURLToPath(clean);
    } catch {
      // Fallback for Windows-style file:///C:/...
      const stripped = clean.replace(/^file:\/\/\/?/i, "");
      return decodeURIComponent(stripped);
    }
  }

  if (clean.startsWith("./") || clean.startsWith("../")) {
    return path.resolve(path.dirname(sourceFile), clean);
  }

  return path.resolve(workspaceRoot, clean);
}

/**
 * Extract concrete local file references outside code fences while strictly exempting
 * npm @scope/pkg references, email addresses, CSS @rules, URLs, and template placeholders.
 */
export function extractDeadLocalRefs(
  item: DiscoveredRuleOrSkill,
  workspaceRoot: string,
): Array<{ ref: string; line: number }> {
  // Only check workspace-scoped rules & skills against workspace files so global plugins
  // pointing to machine-specific paths never cause false positives.
  if (item.scope !== "workspace") return [];

  const bodyLines = stripFencedCodeAndInlineCode(item.frontmatter.body);
  const offset = item.frontmatter.bodyStartLine - 1;
  const dead: Array<{ ref: string; line: number }> = [];
  const seen = new Set<string>();

  const checkRef = (rawRef: string, line: number, isMarkdownLink: boolean) => {
    const clean = rawRef.trim();
    if (isPlaceholderPath(clean)) return;

    // For non-link @path references, require explicit relative prefix or known workspace dir + file extension
    if (!isMarkdownLink) {
      const lower = clean.toLowerCase();
      const hasKnownPrefix = KNOWN_PATH_PREFIXES.some((p) => lower.startsWith(p));
      const hasFileExt = /\.[a-z0-9]{1,8}$/i.test(clean);
      if (!hasKnownPrefix || !hasFileExt) return;
    } else {
      // Skip bare directory links without slash/extension or anchor-only refs
      if (!clean.includes("/") && !clean.includes("\\") && !/\.[a-z0-9]{1,8}$/i.test(clean)) {
        return;
      }
    }

    const resolved = resolveCandidateFile(clean, item.filePath, workspaceRoot);
    if (!resolved) return;

    // For markdown links, check relative to file dir first, then workspace root
    const altResolved =
      isMarkdownLink && !clean.toLowerCase().startsWith("file://") && !clean.startsWith("./") && !clean.startsWith("../")
        ? path.resolve(path.dirname(item.filePath), clean.replace(/#.*$/, ""))
        : undefined;

    const exists =
      fs.existsSync(resolved) ||
      (altResolved ? fs.existsSync(altResolved) : false);

    if (!exists) {
      const key = `${line}:${clean}`;
      if (!seen.has(key)) {
        seen.add(key);
        dead.push({ ref: clean, line });
      }
    }
  };

  for (const entry of bodyLines) {
    const lineNo = entry.line + offset;
    const text = entry.text;

    // 1. Markdown links: [label](target)
    const mdLinkRe = /\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m: RegExpExecArray | null;
    while ((m = mdLinkRe.exec(text)) !== null) {
      checkRef(m[1]!, lineNo, true);
    }

    // 2. Explicit Claude/Cursor/Antigravity @path mentions (strictly NOT emails or @scope/pkg)
    const atPathRe = /(?:^|[\s(])@((?:\.\.?\/|[a-zA-Z0-9_-]+\/)[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})\b/g;
    while ((m = atPathRe.exec(text)) !== null) {
      const candidate = m[1]!;
      // Exempt npm scoped packages like @types/node, @modelcontextprotocol/sdk, @playwright/mcp
      const lower = candidate.toLowerCase();
      if (!KNOWN_PATH_PREFIXES.some((p) => lower.startsWith(p))) continue;
      checkRef(candidate, lineNo, false);
    }
  }

  return dead;
}

function gradeFromScore(score: number): HealthGrade {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}

export function runXRay(options: XRayOptions = {}): XRayReport {
  const env = options.env ?? process.env;
  const discovery = discoverAll(options);
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const dataDir = options.dataDir ?? resolveDataDir(env, homeDir);
  const config = loadCtxLatchConfig(discovery.workspaceRoot, dataDir);
  const ignoredRules = new Set(config.ignoreRules.map((r) => r.toUpperCase()));
  const ignoredPaths = new Set(config.ignorePaths.map((p) => normalizePosix(p).toLowerCase()));

  const isIgnored = (ruleId: string, relFile: string) =>
    ignoredRules.has(ruleId.toUpperCase()) ||
    ignoredPaths.has(normalizePosix(relFile).toLowerCase());

  const findings: Finding[] = [];

  // --- C002: Broken JSON/JSONC MCP config files ---
  for (const issue of discovery.configIssues) {
    if (isIgnored("C002", issue.relPath)) continue;
    findings.push({
      ruleId: "C002",
      track: "health",
      severity: "high",
      penalty: PENALTY.high,
      host: issue.host,
      file: issue.filePath,
      relFile: issue.relPath,
      line: issue.line,
      message: issue.message,
      suggestion: "Fix JSON/JSONC syntax so the host can load this MCP configuration cleanly.",
    });
  }

  // --- Inspect Rules & Skills for C001 (dead refs), C002 (frontmatter), C003 (duplicates), C102 (heavy always_on) ---
  const allDocs = [...discovery.rules, ...discovery.skills];
  const hashBuckets = new Map<string, DiscoveredRuleOrSkill[]>();

  for (const item of allDocs) {
    // C001: Dead file links in workspace rules/skills
    if (!isIgnored("C001", item.relPath)) {
      const deadRefs = extractDeadLocalRefs(item, discovery.workspaceRoot);
      for (const dead of deadRefs) {
        findings.push({
          ruleId: "C001",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: dead.line,
          message: `Broken local file reference "${dead.ref}" in ${item.relPath}:${dead.line}`,
          suggestion: "Update or remove this stale file path so agents do not hallucinate deleted files.",
          targetId: item.id,
        });
      }
    }

    // C002: Frontmatter syntax / schema errors
    if (!isIgnored("C002", item.relPath)) {
      for (const fmErr of item.frontmatter.errors) {
        findings.push({
          ruleId: "C002",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: fmErr.line,
          message: `Frontmatter error: ${fmErr.message}`,
          suggestion: "Fix YAML frontmatter delimiters and key/value syntax.",
          targetId: item.id,
        });
      }
      if (item.kind === "rule" && item.host === "antigravity" && item.frontmatter.globsIsArray) {
        findings.push({
          ruleId: "C002",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: 2,
          message: "Antigravity rule frontmatter uses YAML array for `globs`; must be a comma-separated string.",
          suggestion: 'Change `globs` to a single comma-separated string, e.g. `globs: "src/**/*.ts, test/**/*.ts"`.',
          targetId: item.id,
        });
      }
      if (item.kind === "skill" && item.frontmatter.hasFrontmatter) {
        const folderName = path.basename(path.dirname(item.filePath));
        const fmName = typeof item.frontmatter.data.name === "string" ? item.frontmatter.data.name.trim() : "";
        if (fmName && fmName !== folderName) {
          findings.push({
            ruleId: "C002",
            track: "health",
            severity: "high",
            penalty: PENALTY.high,
            host: item.host,
            file: item.filePath,
            relFile: item.relPath,
            line: 2,
            message: `SKILL.md frontmatter name "${fmName}" does not match folder name "${folderName}".`,
            suggestion: `Set frontmatter \`name: ${folderName}\` or rename the parent folder.`,
            targetId: item.id,
          });
        }
      }
    }

    // Track identical non-trivial content (> 150 tokens) across different files for C003
    if (item.kind === "rule" && item.loadMode === "always_on" && item.turn0Tokens >= 150) {
      const bucketKey = `${item.host}:${item.contentHash}`;
      const list = hashBuckets.get(bucketKey) ?? [];
      list.push(item);
      hashBuckets.set(bucketKey, list);
    }

    // C102: Diet opportunity — large always_on rule without globs (>= 1,200 tokens)
    if (
      item.kind === "rule" &&
      item.loadMode === "always_on" &&
      !item.globs &&
      item.turn0Tokens >= 1200 &&
      !isIgnored("C102", item.relPath)
    ) {
      const progressiveTurn0 = 45;
      const reclaimable = Math.max(0, item.turn0Tokens - progressiveTurn0);
      findings.push({
        ruleId: "C102",
        track: "diet",
        severity: "info",
        penalty: 0,
        reclaimableTokens: reclaimable,
        host: item.host,
        file: item.filePath,
        relFile: item.relPath,
        line: 1,
        message: `Large always-on rule (${item.turn0Tokens.toLocaleString()} tokens) loads on every turn without path globs.`,
        suggestion:
          item.scope === "workspace"
            ? `Convert to on-demand SKILL.md or model_decision rule with \`ctxlatch slim --apply\` (reclaims ~${reclaimable.toLocaleString()} tokens/turn).`
            : `Consider converting to progressive disclosure (reclaims ~${reclaimable.toLocaleString()} tokens/turn).`,
        canAutoSlim: item.scope === "workspace",
        targetId: item.id,
      });
    }
  }

  // C003: Exact duplicate always-on rule files injected by the same host
  for (const [, dupes] of hashBuckets) {
    if (dupes.length < 2) continue;
    const primary = dupes[0]!;
    for (let i = 1; i < dupes.length; i++) {
      const dup = dupes[i]!;
      if (isIgnored("C003", dup.relPath)) continue;
      findings.push({
        ruleId: "C003",
        track: "health",
        severity: "medium",
        penalty: PENALTY.medium,
        reclaimableTokens: dup.turn0Tokens,
        host: dup.host,
        file: dup.filePath,
        relFile: dup.relPath,
        line: 1,
        message: `Duplicate always-on rule content (${dup.turn0Tokens.toLocaleString()} tokens) identical to ${primary.relPath}.`,
        suggestion: "Deduplicate so the same instructions are not injected twice into Turn-0 context.",
        targetId: dup.id,
      });
    }
  }

  // --- Inspect MCP Servers for C101 (heavy MCP), C103 (too many eager tools), C104 (unprobed custom stdio) ---
  const eagerToolsByHost = new Map<HostId, number>();
  for (const srv of discovery.mcpServers) {
    if (!srv.disabled) {
      eagerToolsByHost.set(srv.host, (eagerToolsByHost.get(srv.host) ?? 0) + srv.eagerToolsCount);
    }

    if (!srv.disabled && srv.turn0Tokens >= 4000 && !isIgnored("C101", srv.relConfigPath)) {
      const reclaimable = Math.round(srv.turn0Tokens * 0.92);
      findings.push({
        ruleId: "C101",
        track: "diet",
        severity: "info",
        penalty: 0,
        reclaimableTokens: reclaimable,
        host: srv.host,
        file: srv.configPath,
        relFile: srv.relConfigPath,
        message: `Heavy MCP server "${srv.name}" adds ~${srv.turn0Tokens.toLocaleString()} tokens (${srv.eagerToolsCount} eager tools, source: ${srv.tokenSource}).`,
        suggestion:
          srv.scope === "workspace"
            ? `Switch to a leaner profile (\`ctxlatch profile use minimal --apply\`) when not needed.`
            : `Consider disabling globally when idle or configuring lazy tools / workspace-scoped profiles.`,
        canAutoSlim: srv.scope === "workspace",
        targetId: srv.id,
      });
    }

    if (!srv.disabled && srv.probeEligible && srv.tokenSource === "heuristic" && !isIgnored("C104", srv.relConfigPath)) {
      findings.push({
        ruleId: "C104",
        track: "diet",
        severity: "info",
        penalty: 0,
        host: srv.host,
        file: srv.configPath,
        relFile: srv.relConfigPath,
        message: `Custom stdio MCP "${srv.name}" uses heuristic estimate (~${srv.turn0Tokens.toLocaleString()} tokens).`,
        suggestion: `Run \`ctxlatch probe --server ${srv.serverKey}\` to measure and cache its exact tools/list token size.`,
        targetId: srv.id,
      });
    }
  }

  for (const [host, count] of eagerToolsByHost) {
    if (count > 40 && !isIgnored("C103", host)) {
      findings.push({
        ruleId: "C103",
        track: "diet",
        severity: "info",
        penalty: 0,
        host,
        file: discovery.workspaceRoot,
        relFile: ".",
        message: `Host "${host}" loads ${count} eager MCP tools at Turn 0 (threshold: 40), diluting tool-selection accuracy.`,
        suggestion: "Group domain-specific MCP servers into workspace profiles (`minimal` / `frontend` / `backend`).",
      });
    }
  }

  // --- Aggregate totals & per-host breakdowns ---
  const rulesTokens = discovery.rules.reduce((s, r) => s + r.turn0Tokens, 0);
  const skillsTurn0Tokens = discovery.skills.reduce((s, r) => s + r.turn0Tokens, 0);
  const mcpTokens = discovery.mcpServers.reduce((s, m) => s + m.turn0Tokens, 0);
  const turn0Tokens = rulesTokens + skillsTurn0Tokens + mcpTokens;
  const deferredTokens =
    discovery.rules.reduce((s, r) => s + r.deferredTokens, 0) +
    discovery.skills.reduce((s, r) => s + r.deferredTokens, 0) +
    discovery.mcpServers.reduce((s, m) => s + m.deferredTokens, 0);

  // Deduplicate reclaimable tokens per targetId
  const reclaimByTarget = new Map<string, number>();
  for (const f of findings) {
    if (!f.reclaimableTokens || f.reclaimableTokens <= 0) continue;
    const key = f.targetId ?? `${f.ruleId}:${f.relFile}`;
    reclaimByTarget.set(key, Math.max(reclaimByTarget.get(key) ?? 0, f.reclaimableTokens));
  }
  const reclaimableTokens = Math.min(
    turn0Tokens,
    Array.from(reclaimByTarget.values()).reduce((a, b) => a + b, 0),
  );
  const reclaimablePercent = turn0Tokens > 0 ? Math.round((reclaimableTokens / turn0Tokens) * 100) : 0;

  // C004: Explicit Turn-0 budget breach (only if user configured maxStartupTokens > 0)
  const effectiveBudget =
    typeof options.maxStartupTokens === "number" && options.maxStartupTokens > 0
      ? options.maxStartupTokens
      : typeof config.maxStartupTokens === "number" && config.maxStartupTokens > 0
        ? config.maxStartupTokens
        : 0;

  if (effectiveBudget > 0 && turn0Tokens > effectiveBudget && !isIgnored("C004", ".")) {
    const over = turn0Tokens - effectiveBudget;
    findings.push({
      ruleId: "C004",
      track: "health",
      severity: "medium",
      penalty: PENALTY.medium,
      host: "shared",
      file: discovery.workspaceRoot,
      relFile: ".",
      message: `Turn-0 startup context (${turn0Tokens.toLocaleString()} tokens) exceeds configured budget of ${effectiveBudget.toLocaleString()} tokens (+${over.toLocaleString()} over).`,
      suggestion: "Run `ctxlatch slim` or switch to a leaner profile to bring startup context within budget.",
    });
  }

  // Per-host breakdown
  const hostMap = new Map<HostId, HostBreakdown>();
  const ensureHost = (host: HostId): HostBreakdown => {
    let b = hostMap.get(host);
    if (!b) {
      b = {
        host,
        turn0Tokens: 0,
        deferredTokens: 0,
        reclaimableTokens: 0,
        rulesCount: 0,
        skillsCount: 0,
        mcpServersCount: 0,
        eagerToolCount: 0,
      };
      hostMap.set(host, b);
    }
    return b;
  };

  for (const r of discovery.rules) {
    const b = ensureHost(r.host);
    b.turn0Tokens += r.turn0Tokens;
    b.deferredTokens += r.deferredTokens;
    b.rulesCount++;
    b.reclaimableTokens += reclaimByTarget.get(r.id) ?? 0;
  }
  for (const sk of discovery.skills) {
    const b = ensureHost(sk.host);
    b.turn0Tokens += sk.turn0Tokens;
    b.deferredTokens += sk.deferredTokens;
    b.skillsCount++;
  }
  for (const m of discovery.mcpServers) {
    const b = ensureHost(m.host);
    b.turn0Tokens += m.turn0Tokens;
    b.deferredTokens += m.deferredTokens;
    b.mcpServersCount++;
    b.eagerToolCount += m.eagerToolsCount;
    b.reclaimableTokens += reclaimByTarget.get(m.id) ?? 0;
  }

  const byHost = Array.from(hostMap.values()).sort((a, b) => b.turn0Tokens - a.turn0Tokens);

  // Leaderboard sorted by Turn-0 token weight
  const leaderboard: LeaderboardEntry[] = [
    ...discovery.mcpServers.map((m): LeaderboardEntry => ({
      id: m.id,
      label: `mcp:${m.name}`,
      kind: "mcp-server",
      host: m.host,
      scope: m.scope,
      loadMode: m.disabled ? "disabled" : m.eagerToolsCount > 0 ? "always_on" : "on_demand",
      turn0Tokens: m.turn0Tokens,
      deferredTokens: m.deferredTokens,
      reclaimableTokens: reclaimByTarget.get(m.id) ?? 0,
      tokenSource: m.tokenSource,
      file: m.configPath,
      relFile: m.relConfigPath,
      canAutoSlim: m.scope === "workspace" && !m.disabled && m.turn0Tokens >= 4000,
    })),
    ...discovery.rules.map((r): LeaderboardEntry => ({
      id: r.id,
      label: r.relPath,
      kind: "rule",
      host: r.host,
      scope: r.scope,
      loadMode: r.loadMode,
      turn0Tokens: r.turn0Tokens,
      deferredTokens: r.deferredTokens,
      reclaimableTokens: reclaimByTarget.get(r.id) ?? 0,
      tokenSource: "exact-file",
      file: r.filePath,
      relFile: r.relPath,
      canAutoSlim: r.scope === "workspace" && r.loadMode === "always_on" && !r.globs && r.turn0Tokens >= 1200,
    })),
    ...discovery.skills.map((s): LeaderboardEntry => ({
      id: s.id,
      label: `skill:${s.name}`,
      kind: "skill",
      host: s.host,
      scope: s.scope,
      loadMode: s.loadMode,
      turn0Tokens: s.turn0Tokens,
      deferredTokens: s.deferredTokens,
      reclaimableTokens: 0,
      tokenSource: "exact-file",
      file: s.filePath,
      relFile: s.relPath,
      canAutoSlim: false,
    })),
  ].sort((a, b) => b.turn0Tokens - a.turn0Tokens || b.deferredTokens - a.deferredTokens);

  // Health Score (only health-track findings deduct points; zero penalty for valid official setups!)
  let totalPenalty = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let dietTipsCount = 0;
  for (const f of findings) {
    if (f.track === "health") {
      totalPenalty += f.penalty;
      if (f.severity === "high") highCount++;
      else if (f.severity === "medium") mediumCount++;
      else if (f.severity === "low") lowCount++;
    } else {
      dietTipsCount++;
    }
  }
  const score = Math.max(0, 100 - totalPenalty);
  const grade = gradeFromScore(score);

  return {
    version: CTXLATCH_VERSION,
    generatedAt: new Date().toISOString(),
    workspaceRoot: discovery.workspaceRoot,
    workspaceOnly: discovery.workspaceOnly,
    hostsDetected: discovery.hostsDetected,
    activeProfile: config.activeProfile,
    availableProfiles: Object.keys(config.profiles),
    totals: {
      turn0Tokens,
      deferredTokens,
      reclaimableTokens,
      reclaimablePercent,
      rulesTokens,
      skillsTurn0Tokens,
      mcpTokens,
      eagerToolCount: discovery.mcpServers.reduce((s, m) => s + m.eagerToolsCount, 0),
      rulesCount: discovery.rules.length,
      skillsCount: discovery.skills.length,
      mcpServersCount: discovery.mcpServers.length,
    },
    health: {
      score,
      grade,
      highCount,
      mediumCount,
      lowCount,
      dietTipsCount,
    },
    byHost,
    leaderboard,
    findings,
    rules: discovery.rules.map(({ content: _c, ...rest }) => rest),
    skills: discovery.skills.map(({ content: _c, ...rest }) => rest),
    mcpServers: discovery.mcpServers,
  };
}
