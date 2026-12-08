import fs from "node:fs";
import path from "node:path";
import {
  loadCtxLatchConfig,
  normalizePosix,
  realpathSafe,
  resolveDataDir,
  resolveHomeDir,
  toRelativeSafe,
} from "../config.js";
import { parseFrontmatter, parseJsoncSafe } from "../discover/parse.js";
import { runXRay } from "../doctor/index.js";
import { createBackupSnapshot } from "./backup.js";

export interface PlannedMutation {
  filePath: string;
  relPath: string;
  action: "update" | "create";
  summary: string;
  nextContent: string;
}

export interface ProfileSwitchResult {
  ok: boolean;
  profile: string;
  applied: boolean;
  backupId?: string;
  changes: Array<{ relPath: string; action: "update" | "create"; summary: string }>;
  toggledServers: Array<{ server: string; file: string; disabled: boolean }>;
  note?: string;
  error?: string;
}

export interface SlimResult {
  ok: boolean;
  applied: boolean;
  backupId?: string;
  changes: Array<{ relPath: string; action: "update" | "create"; summary: string; estimatedSavedTokens: number }>;
  totalEstimatedSavedTokens: number;
  error?: string;
}

function isInsideWorkspace(workspaceRoot: string, targetPath: string): boolean {
  const ws = normalizePosix(realpathSafe(workspaceRoot)).toLowerCase();
  const wsPrefix = ws.endsWith("/") ? ws : `${ws}/`;
  const resolvedLexical = normalizePosix(path.resolve(targetPath)).toLowerCase();
  if (resolvedLexical !== ws && !resolvedLexical.startsWith(wsPrefix)) return false;

  // Also resolve symlinks on existing files or parent directory to block symlink-escape writes
  const realTarget = fs.existsSync(targetPath)
    ? normalizePosix(realpathSafe(targetPath)).toLowerCase()
    : normalizePosix(path.join(realpathSafe(path.dirname(targetPath)), path.basename(targetPath))).toLowerCase();
  return realTarget === ws || realTarget.startsWith(wsPrefix);
}

function matchesServerPattern(serverKey: string, patterns: string[]): boolean {
  const lower = serverKey.toLowerCase();
  return patterns.some((p) => {
    const norm = p.trim().toLowerCase();
    return norm === "*" || lower === norm || lower.includes(norm);
  });
}

function applyPlannedMutations(params: {
  workspaceRoot: string;
  dataDir: string;
  action: string;
  summary: string;
  mutations: PlannedMutation[];
}): string {
  const { workspaceRoot, dataDir, action, summary, mutations } = params;
  const backup = createBackupSnapshot({
    dataDir,
    workspaceRoot,
    action,
    summary,
    targetPaths: mutations.map((m) => m.filePath),
  });
  for (const m of mutations) {
    fs.mkdirSync(path.dirname(m.filePath), { recursive: true });
    fs.writeFileSync(m.filePath, m.nextContent, "utf8");
  }
  return backup.id;
}

/**
 * Switches workspace MCP/rule profile safely inside the workspace only.
 * Never mutates global ~/.gemini/config/config.json or other machines/windows.
 */
export function switchWorkspaceProfile(params: {
  workspaceRoot: string;
  profileName: string;
  apply?: boolean;
  dataDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): ProfileSwitchResult {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);
  const config = loadCtxLatchConfig(workspaceRoot, dataDir);
  const profileName = params.profileName.trim();
  const spec = config.profiles[profileName];

  if (!spec) {
    return {
      ok: false,
      profile: profileName,
      applied: false,
      changes: [],
      toggledServers: [],
      error: `Unknown profile "${profileName}". Available profiles: ${Object.keys(config.profiles).join(", ")}`,
    };
  }

  const workspaceMcpConfigs = [
    path.join(workspaceRoot, ".mcp.json"),
    path.join(workspaceRoot, ".cursor", "mcp.json"),
    path.join(workspaceRoot, ".agents", "mcp_config.json"),
  ].filter((p) => fs.existsSync(p));

  const mutations: PlannedMutation[] = [];
  const toggledServers: ProfileSwitchResult["toggledServers"] = [];

  for (const cfgPath of workspaceMcpConfigs) {
    const raw = fs.readFileSync(cfgPath, "utf8");
    const parsed = parseJsoncSafe(raw);
    if (!parsed || !parsed.mcpServers || typeof parsed.mcpServers !== "object") continue;

    const servers = parsed.mcpServers as Record<string, Record<string, unknown>>;
    let changed = false;

    for (const [srvKey, srvObj] of Object.entries(servers)) {
      if (!srvObj || typeof srvObj !== "object" || Array.isArray(srvObj)) continue;
      let shouldDisable: boolean;
      if (spec.enableMcpServers && spec.enableMcpServers.length > 0) {
        shouldDisable = !matchesServerPattern(srvKey, spec.enableMcpServers);
      } else {
        shouldDisable = matchesServerPattern(srvKey, spec.disableMcpServers ?? []);
      }

      const wasDisabled = srvObj.disabled === true;
      if (shouldDisable && !wasDisabled) {
        srvObj.disabled = true;
        changed = true;
        toggledServers.push({ server: srvKey, file: toRelativeSafe(workspaceRoot, cfgPath), disabled: true });
      } else if (!shouldDisable && wasDisabled) {
        delete srvObj.disabled;
        changed = true;
        toggledServers.push({ server: srvKey, file: toRelativeSafe(workspaceRoot, cfgPath), disabled: false });
      }
    }

    if (changed) {
      mutations.push({
        filePath: cfgPath,
        relPath: toRelativeSafe(workspaceRoot, cfgPath),
        action: "update",
        summary: `Applied profile "${profileName}" MCP server toggles`,
        nextContent: JSON.stringify(parsed, null, 2) + "\n",
      });
    }
  }

  // Persist activeProfile in workspace .agents/ctxlatch.json
  const wsCfgPath = path.join(workspaceRoot, ".agents", "ctxlatch.json");
  const existingWsCfg = fs.existsSync(wsCfgPath)
    ? parseJsoncSafe(fs.readFileSync(wsCfgPath, "utf8")) ?? {}
    : {};
  if (existingWsCfg.activeProfile !== profileName) {
    const nextWsCfg = { ...existingWsCfg, activeProfile: profileName };
    mutations.push({
      filePath: wsCfgPath,
      relPath: toRelativeSafe(workspaceRoot, wsCfgPath),
      action: fs.existsSync(wsCfgPath) ? "update" : "create",
      summary: `Set activeProfile to "${profileName}"`,
      nextContent: JSON.stringify(nextWsCfg, null, 2) + "\n",
    });
  }

  let backupId: string | undefined;
  if (params.apply && mutations.length > 0) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: `profile:${profileName}`,
      summary: `Switch workspace profile to ${profileName}`,
      mutations,
    });
  }

  return {
    ok: true,
    profile: profileName,
    applied: Boolean(params.apply && mutations.length > 0),
    backupId,
    changes: mutations.map((m) => ({ relPath: m.relPath, action: m.action, summary: m.summary })),
    toggledServers,
    note:
      workspaceMcpConfigs.length === 0
        ? "No workspace MCP config files (.mcp.json, .cursor/mcp.json, .agents/mcp_config.json) found. Recorded activeProfile in .agents/ctxlatch.json; global Antigravity plugins remain untouched for safety."
        : undefined,
  };
}

function buildDescriptionFromBody(filePath: string, body: string): string {
  const firstHeading = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith("# "));
  const cleanHeading = firstHeading
    ? firstHeading.replace(/^#+\s*/, "").replace(/["\r\n]/g, "").slice(0, 90)
    : path.basename(filePath, path.extname(filePath));
  return `Apply when working on ${cleanHeading}.`;
}

/**
 * Converts a workspace always-on rule file into progressive disclosure (`model_decision` or `alwaysApply: false` / globs)
 * with automatic SHA-256 snapshot backup.
 */
export function slimWorkspaceRule(params: {
  workspaceRoot: string;
  targetFile: string;
  globs?: string;
  apply?: boolean;
  dataDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): SlimResult {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);
  const absTarget = path.resolve(workspaceRoot, params.targetFile);

  if (!isInsideWorkspace(workspaceRoot, absTarget)) {
    return {
      ok: false,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0,
      error: "Refusing to modify files outside the active workspace root.",
    };
  }
  if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isFile()) {
    return {
      ok: false,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0,
      error: `Target rule file not found: ${params.targetFile}`,
    };
  }

  const raw = fs.readFileSync(absTarget, "utf8");
  const fm = parseFrontmatter(raw);
  const isCursorMdc = absTarget.toLowerCase().endsWith(".mdc");
  const desc =
    typeof fm.data.description === "string" && fm.data.description.trim()
      ? fm.data.description.trim()
      : buildDescriptionFromBody(absTarget, fm.body);

  let nextFrontmatter: string;
  if (isCursorMdc) {
    const lines = ["---", `description: ${JSON.stringify(desc)}`];
    if (params.globs?.trim()) {
      lines.push(`globs: ${JSON.stringify(params.globs.trim())}`);
    }
    lines.push("alwaysApply: false", "---");
    nextFrontmatter = lines.join("\n");
  } else {
    const lines = ["---"];
    if (params.globs?.trim()) {
      lines.push("trigger: glob", `globs: ${JSON.stringify(params.globs.trim())}`);
    } else {
      lines.push("trigger: model_decision");
    }
    lines.push(`description: ${JSON.stringify(desc)}`, "---");
    nextFrontmatter = lines.join("\n");
  }

  const nextContent = `${nextFrontmatter}\n\n${fm.body.replace(/^\s+/, "")}`;
  const relPath = toRelativeSafe(workspaceRoot, absTarget);
  const savedTokens = Math.max(0, Math.ceil(raw.length / 3.8) - 45);

  const mutation: PlannedMutation = {
    filePath: absTarget,
    relPath,
    action: "update",
    summary: params.globs?.trim()
      ? `Convert always-on rule to glob-scoped (${params.globs.trim()})`
      : "Convert always-on rule to progressive on-demand loading",
    nextContent,
  };

  let backupId: string | undefined;
  if (params.apply) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: "slim:rule",
      summary: `Slim rule ${relPath} to progressive loading`,
      mutations: [mutation],
    });
  }

  return {
    ok: true,
    applied: Boolean(params.apply),
    backupId,
    changes: [
      {
        relPath,
        action: "update",
        summary: mutation.summary,
        estimatedSavedTokens: savedTokens,
      },
    ],
    totalEstimatedSavedTokens: savedTokens,
  };
}

/**
 * Finds all auto-slimmable workspace always-on rules (C102) and previews or converts them atomically.
 */
export function slimWorkspaceCandidates(params: {
  workspaceRoot: string;
  apply?: boolean;
  dataDir?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
}): SlimResult {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);

  const report = runXRay({ workspaceRoot, homeDir, dataDir, workspaceOnly: true, env });
  const candidates = report.findings.filter(
    (f) => f.ruleId === "C102" && f.canAutoSlim && isInsideWorkspace(workspaceRoot, f.file),
  );

  if (candidates.length === 0) {
    return {
      ok: true,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0,
    };
  }

  const mutations: PlannedMutation[] = [];
  const changes: SlimResult["changes"] = [];
  let totalSaved = 0;

  for (const c of candidates) {
    const raw = fs.readFileSync(c.file, "utf8");
    const fm = parseFrontmatter(raw);
    const isCursorMdc = c.file.toLowerCase().endsWith(".mdc");
    const desc =
      typeof fm.data.description === "string" && fm.data.description.trim()
        ? fm.data.description.trim()
        : buildDescriptionFromBody(c.file, fm.body);
    const header = isCursorMdc
      ? `---\ndescription: ${JSON.stringify(desc)}\nalwaysApply: false\n---`
      : `---\ntrigger: model_decision\ndescription: ${JSON.stringify(desc)}\n---`;
    const nextContent = `${header}\n\n${fm.body.replace(/^\s+/, "")}`;
    const saved = c.reclaimableTokens ?? 0;
    totalSaved += saved;

    mutations.push({
      filePath: c.file,
      relPath: c.relFile,
      action: "update",
      summary: "Convert always-on rule to progressive on-demand loading",
      nextContent,
    });
    changes.push({
      relPath: c.relFile,
      action: "update",
      summary: "Convert always-on rule to progressive on-demand loading",
      estimatedSavedTokens: saved,
    });
  }

  let backupId: string | undefined;
  if (params.apply && mutations.length > 0) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: "slim:all",
      summary: `Slim ${mutations.length} workspace always-on rule(s) to progressive loading`,
      mutations,
    });
  }

  return {
    ok: true,
    applied: Boolean(params.apply && mutations.length > 0),
    backupId,
    changes,
    totalEstimatedSavedTokens: totalSaved,
  };
}
