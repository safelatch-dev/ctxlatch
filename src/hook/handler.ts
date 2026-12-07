// Zero-subprocess, zero-network SessionStart hook handler.
// Strictly silent (0 tokens injected) when workspace rules & budget are healthy.
import path from "node:path";
import { resolveDataDir, resolveHomeDir } from "../config.js";
import { runXRay } from "../doctor/index.js";

export type HookMode = "session-start" | "claude-session-start" | "cursor-session-start";

export interface HookInputPayload {
  cwd?: string;
  workspace?: string;
  workspace_roots?: string[];
  project_dir?: string;
}

export function evaluateSessionStart(
  mode: HookMode,
  payload: HookInputPayload,
  env: NodeJS.ProcessEnv = process.env,
): Record<string, unknown> {
  const rawCwd =
    payload.cwd ||
    payload.project_dir ||
    payload.workspace ||
    (Array.isArray(payload.workspace_roots) ? payload.workspace_roots[0] : undefined) ||
    process.cwd();

  const workspaceRoot = path.resolve(rawCwd);
  const homeDir = resolveHomeDir(env);
  const dataDir = resolveDataDir(env, homeDir);

  const report = runXRay({
    workspaceRoot,
    homeDir,
    dataDir,
    workspaceOnly: true,
    env,
  });

  const healthIssues = report.findings.filter((f) => f.track === "health");
  if (healthIssues.length === 0) {
    // 0-token silence when healthy!
    return {};
  }

  const deadLinks = healthIssues.filter((f) => f.ruleId === "C001").length;
  const syntaxErrs = healthIssues.filter((f) => f.ruleId === "C002").length;
  const dupes = healthIssues.filter((f) => f.ruleId === "C003").length;
  const budgetOver = healthIssues.filter((f) => f.ruleId === "C004").length;

  const parts: string[] = [];
  if (deadLinks > 0) parts.push(`${deadLinks} broken rule link${deadLinks > 1 ? "s" : ""}`);
  if (syntaxErrs > 0) parts.push(`${syntaxErrs} config/frontmatter error${syntaxErrs > 1 ? "s" : ""}`);
  if (dupes > 0) parts.push(`${dupes} duplicate rule${dupes > 1 ? "s" : ""}`);
  if (budgetOver > 0) parts.push("Turn-0 budget exceeded");

  const notice =
    `[CtxLatch] Workspace hygiene warning (${parts.join(", ")}; Health ${report.health.score}/100, ` +
    `Turn-0 ${report.totals.turn0Tokens.toLocaleString()} tok). Run \`ctxlatch xray\` or open the CtxLatch pane.`;

  if (mode === "claude-session-start") {
    return {
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: notice,
      },
    };
  }

  if (mode === "cursor-session-start") {
    return {
      additional_context: notice,
    };
  }

  // Antigravity SessionStart output
  return {
    systemMessage: notice,
  };
}
