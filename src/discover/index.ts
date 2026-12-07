import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  normalizePosix,
  realpathSafe,
  resolveAntigravityAppDataDir,
  resolveDataDir,
  resolveHomeDir,
  toRelativeSafe,
} from "../config.js";
import { lookupMcpCatalog, readProbedSchemaCache, readAntigravityMcpCache } from "../profiler/catalog.js";
import type {
  ConfigParseIssue,
  DiscoveredMcpServer,
  DiscoveredRuleOrSkill,
  DiscoveryResult,
  HostId,
  ItemScope,
  LoadMode,
} from "../types.js";
import {
  estimateTokens,
  parseCodexTomlMcpServers,
  parseFrontmatter,
  parseJsoncWithError,
} from "./parse.js";

const MAX_READ_BYTES = 2 * 1024 * 1024;

export interface DiscoverOptions {
  workspaceRoot?: string;
  homeDir?: string;
  dataDir?: string;
  workspaceOnly?: boolean;
  env?: NodeJS.ProcessEnv;
}

function sha256Short(text: string): string {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function safeReadText(filePath: string): { content: string; sizeBytes: number } | undefined {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return undefined;
    const content = fs.readFileSync(filePath, "utf8");
    return { content, sizeBytes: stat.size };
  } catch {
    return undefined;
  }
}

function listFilesShallow(dir: string, exts: string[]): string[] {
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        out.push(path.join(dir, entry.name));
      }
    }
    return out.sort();
  } catch {
    return [];
  }
}

function listSkillFiles(skillsRoot: string): string[] {
  try {
    const entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path.join(skillsRoot, entry.name, "SKILL.md");
      if (fs.existsSync(skillFile)) {
        out.push(skillFile);
      }
    }
    return out.sort();
  } catch {
    return [];
  }
}

function classifyRuleLoadMode(
  host: HostId,
  filePath: string,
  fmData: Record<string, string | boolean | string[]>,
): { loadMode: LoadMode; globs?: string } {
  const rawGlobs = fmData.globs;
  const globs =
    typeof rawGlobs === "string" && rawGlobs.trim()
      ? rawGlobs.trim()
      : Array.isArray(rawGlobs) && rawGlobs.length > 0
        ? rawGlobs.join(", ")
        : undefined;

  if (fmData.enabled === false || fmData.disabled === true) {
    return { loadMode: "disabled", globs };
  }

  const trigger = typeof fmData.trigger === "string" ? fmData.trigger.trim().toLowerCase() : "";
  if (trigger === "model_decision" || trigger === "manual") {
    return { loadMode: "on_demand", globs };
  }
  if (trigger === "glob" || (trigger !== "always_on" && globs)) {
    return { loadMode: "glob_scoped", globs };
  }
  if (host === "cursor" && filePath.toLowerCase().endsWith(".mdc")) {
    if (fmData.alwaysApply === true) {
      return { loadMode: "always_on", globs };
    }
    if (globs) {
      return { loadMode: "glob_scoped", globs };
    }
    if (fmData.alwaysApply === false || typeof fmData.description === "string") {
      return { loadMode: "on_demand", globs };
    }
  }
  if (host === "copilot" && typeof fmData.applyTo === "string" && fmData.applyTo.trim()) {
    return { loadMode: "glob_scoped", globs: fmData.applyTo.trim() };
  }

  return { loadMode: "always_on", globs };
}

export function discoverAll(options: DiscoverOptions = {}): DiscoveryResult {
  const env = options.env ?? process.env;
  const workspaceRoot = realpathSafe(options.workspaceRoot ?? process.cwd());
  const homeDir = options.homeDir ? realpathSafe(options.homeDir) : resolveHomeDir(env);
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : resolveDataDir(env, homeDir);
  const agyAppDataDir = resolveAntigravityAppDataDir(env, homeDir);
  const workspaceOnly = Boolean(options.workspaceOnly);

  const rules: DiscoveredRuleOrSkill[] = [];
  const skills: DiscoveredRuleOrSkill[] = [];
  const mcpServers: DiscoveredMcpServer[] = [];
  const configIssues: ConfigParseIssue[] = [];
  const seenRulePaths = new Set<string>();
  const seenSkillPaths = new Set<string>();
  const seenMcpKeys = new Set<string>();
  const hostsDetected = new Set<HostId>();

  const agyMcpCache = workspaceOnly ? new Map() : readAntigravityMcpCache(agyAppDataDir);
  const probedCache = readProbedSchemaCache(dataDir);

  const addRule = (filePath: string, host: HostId, scope: ItemScope, pluginName?: string) => {
    const resolved = realpathSafe(filePath);
    const dedupKey = `${host}:${resolved.toLowerCase()}`;
    if (seenRulePaths.has(dedupKey)) return;
    const read = safeReadText(resolved);
    if (!read) return;
    seenRulePaths.add(dedupKey);
    hostsDetected.add(host);

    const fm = parseFrontmatter(read.content);
    const { loadMode, globs } = classifyRuleLoadMode(host, resolved, fm.data);
    const fullTokens = estimateTokens(read.content);

    let turn0Tokens = 0;
    let deferredTokens = 0;
    if (loadMode === "always_on") {
      turn0Tokens = fullTokens;
    } else if (loadMode === "glob_scoped" || loadMode === "on_demand") {
      const desc = typeof fm.data.description === "string" ? fm.data.description : path.basename(resolved);
      turn0Tokens = estimateTokens(`${path.basename(resolved)}: ${desc}`);
      deferredTokens = Math.max(0, fullTokens - turn0Tokens);
    }

    const relPath = toRelativeSafe(workspaceRoot, resolved);
    rules.push({
      id: `rule:${host}:${sha256Short(resolved)}`,
      kind: "rule",
      name: pluginName ? `${pluginName}/${path.basename(resolved)}` : path.basename(resolved),
      host,
      scope,
      pluginName,
      filePath: resolved,
      relPath,
      content: read.content,
      sizeBytes: read.sizeBytes,
      loadMode,
      turn0Tokens,
      deferredTokens,
      globs,
      frontmatter: fm,
      contentHash: sha256Short(read.content.trim()),
    });
  };

  const addSkill = (filePath: string, host: HostId, scope: ItemScope, pluginName?: string) => {
    const resolved = realpathSafe(filePath);
    const dedupKey = `${host}:${resolved.toLowerCase()}`;
    if (seenSkillPaths.has(dedupKey)) return;
    const read = safeReadText(resolved);
    if (!read) return;
    seenSkillPaths.add(dedupKey);
    hostsDetected.add(host);

    const fm = parseFrontmatter(read.content);
    const folderName = path.basename(path.dirname(resolved));
    const skillName = typeof fm.data.name === "string" && fm.data.name.trim() ? fm.data.name.trim() : folderName;
    const desc = typeof fm.data.description === "string" ? fm.data.description : "";
    const fullTokens = estimateTokens(read.content);
    // Progressive disclosure: only name + description enters Turn-0 system prompt
    const turn0Tokens = estimateTokens(`${skillName} (${resolved}): ${desc}`);
    const deferredTokens = Math.max(0, fullTokens - turn0Tokens);

    skills.push({
      id: `skill:${host}:${sha256Short(resolved)}`,
      kind: "skill",
      name: pluginName ? `${pluginName}/${skillName}` : skillName,
      host,
      scope,
      pluginName,
      filePath: resolved,
      relPath: toRelativeSafe(workspaceRoot, resolved),
      content: read.content,
      sizeBytes: read.sizeBytes,
      loadMode: "on_demand",
      turn0Tokens,
      deferredTokens,
      frontmatter: fm,
      contentHash: sha256Short(read.content.trim()),
    });
  };

  const addMcpServer = (params: {
    serverKey: string;
    host: HostId;
    scope: ItemScope;
    pluginName?: string;
    configPath: string;
    rawEntry: Record<string, unknown>;
  }) => {
    const { serverKey, host, scope, pluginName, configPath, rawEntry } = params;
    const resolvedConfig = realpathSafe(configPath);
    const dedupKey = `${host}:${scope}:${pluginName ?? ""}:${serverKey}`;
    if (seenMcpKeys.has(dedupKey)) return;
    seenMcpKeys.add(dedupKey);
    hostsDetected.add(host);

    const command = typeof rawEntry.command === "string" ? rawEntry.command : undefined;
    const args = Array.isArray(rawEntry.args)
      ? rawEntry.args.filter((a): a is string => typeof a === "string")
      : undefined;
    const url =
      typeof rawEntry.url === "string"
        ? rawEntry.url
        : typeof rawEntry.serverUrl === "string"
          ? rawEntry.serverUrl
          : undefined;
    const disabled = rawEntry.disabled === true || rawEntry.enabled === false;
    const transport: DiscoveredMcpServer["transport"] = command
      ? "stdio"
      : url
        ? url.includes("/sse")
          ? "sse"
          : "http"
        : "unknown";

    // Inspect Antigravity per-tool eager/lazy settings if declared
    const toolsCfg =
      rawEntry.tools && typeof rawEntry.tools === "object" && !Array.isArray(rawEntry.tools)
        ? (rawEntry.tools as Record<string, unknown>)
        : undefined;
    const lazyToolNames = new Set<string>();
    const eagerToolNames = new Set<string>();
    if (toolsCfg) {
      for (const [tName, tVal] of Object.entries(toolsCfg)) {
        if (tVal && typeof tVal === "object" && !Array.isArray(tVal)) {
          if ((tVal as Record<string, unknown>).eager === false) lazyToolNames.add(tName);
          if ((tVal as Record<string, unknown>).eager === true) eagerToolNames.add(tName);
        }
      }
    }

    const fullAgyKey = pluginName ? `${pluginName}_${serverKey}` : serverKey;
    const cacheKey = `${fullAgyKey}:${command ?? ""}:${(args ?? []).join(" ")}`;

    let totalTokens = 0;
    let toolCount = 0;
    let eagerCount = 0;
    let lazyCount = 0;
    let turn0Tokens = 0;
    let deferredTokens = 0;
    let tokenSource: DiscoveredMcpServer["tokenSource"] = "heuristic";
    let matchedCatalogKey: string | undefined;

    const hostCacheEntry =
      agyMcpCache.get(fullAgyKey) ?? agyMcpCache.get(serverKey);
    const probedEntry = probedCache[cacheKey] ?? probedCache[serverKey];

    if (hostCacheEntry) {
      tokenSource = "host-cache";
      toolCount = hostCacheEntry.tools.length;
      for (const tool of hostCacheEntry.tools) {
        totalTokens += tool.tokens;
        const isLazy = lazyToolNames.has(tool.name);
        if (isLazy) {
          lazyCount++;
          deferredTokens += tool.tokens;
          turn0Tokens += estimateTokens(tool.name);
        } else {
          eagerCount++;
          turn0Tokens += tool.tokens;
        }
      }
      if (hostCacheEntry.instructionsTokens > 0) {
        turn0Tokens += hostCacheEntry.instructionsTokens;
      }
    } else if (probedEntry) {
      tokenSource = "probed-cache";
      toolCount = probedEntry.tools.length;
      for (const tool of probedEntry.tools) {
        totalTokens += tool.tokens;
        if (lazyToolNames.has(tool.name)) {
          lazyCount++;
          deferredTokens += tool.tokens;
          turn0Tokens += estimateTokens(tool.name);
        } else {
          eagerCount++;
          turn0Tokens += tool.tokens;
        }
      }
    } else {
      const cat = lookupMcpCatalog(fullAgyKey, command, args, url) ?? lookupMcpCatalog(serverKey, command, args, url);
      if (cat) {
        tokenSource = "catalog-benchmark";
        matchedCatalogKey = cat.key;
        toolCount = cat.toolCount;
        totalTokens = cat.estimatedTokens;
      } else {
        tokenSource = "heuristic";
        const declaredCount = eagerToolNames.size + lazyToolNames.size;
        toolCount = declaredCount > 0 ? declaredCount : 6;
        totalTokens = toolCount * 220;
      }

      if (lazyToolNames.size > 0 && eagerToolNames.size === 0) {
        // Explicit lazy tools declared in Antigravity mcp_config.json
        lazyCount = Math.min(toolCount, lazyToolNames.size);
        eagerCount = Math.max(0, toolCount - lazyCount);
        const perTool = totalTokens / Math.max(1, toolCount);
        turn0Tokens = Math.round(eagerCount * perTool + lazyCount * 8);
        deferredTokens = Math.max(0, totalTokens - turn0Tokens);
      } else {
        eagerCount = toolCount;
        lazyCount = 0;
        turn0Tokens = totalTokens;
        deferredTokens = 0;
      }
    }

    if (disabled) {
      deferredTokens = turn0Tokens + deferredTokens;
      turn0Tokens = 0;
      eagerCount = 0;
    }

    mcpServers.push({
      id: `mcp:${host}:${scope}:${sha256Short(`${resolvedConfig}:${serverKey}`)}`,
      name: pluginName ? `${pluginName}/${serverKey}` : serverKey,
      serverKey,
      host,
      scope,
      pluginName,
      configPath: resolvedConfig,
      relConfigPath: toRelativeSafe(workspaceRoot, resolvedConfig),
      transport,
      command,
      args,
      url,
      disabled,
      eagerToolsCount: eagerCount,
      lazyToolsCount: lazyCount,
      toolCount,
      turn0Tokens,
      deferredTokens,
      tokenSource,
      matchedCatalogKey,
      probeEligible: transport === "stdio" && Boolean(command) && !disabled,
    });
  };

  const inspectMcpJsonFile = (
    filePath: string,
    host: HostId,
    scope: ItemScope,
    pluginName?: string,
  ) => {
    if (!fs.existsSync(filePath)) return;
    const read = safeReadText(filePath);
    if (!read || !read.content.trim()) return;
    const parsed = parseJsoncWithError(read.content);
    if (!parsed.value) {
      configIssues.push({
        host,
        scope,
        filePath: realpathSafe(filePath),
        relPath: toRelativeSafe(workspaceRoot, filePath),
        message: `Invalid JSON/JSONC syntax: ${parsed.error ?? "parse error"}`,
        line: 1,
      });
      return;
    }

    const serversObj =
      parsed.value.mcpServers && typeof parsed.value.mcpServers === "object" && !Array.isArray(parsed.value.mcpServers)
        ? (parsed.value.mcpServers as Record<string, unknown>)
        : undefined;
    if (serversObj) {
      for (const [key, entry] of Object.entries(serversObj)) {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          addMcpServer({
            serverKey: key,
            host,
            scope,
            pluginName,
            configPath: filePath,
            rawEntry: entry as Record<string, unknown>,
          });
        }
      }
    }

    // Claude ~/.claude.json project-scoped mcpServers for this workspace
    if (host === "claude-code" && parsed.value.projects && typeof parsed.value.projects === "object") {
      const projects = parsed.value.projects as Record<string, unknown>;
      const normalizedWs = normalizePosix(workspaceRoot).toLowerCase();
      for (const [projPath, projVal] of Object.entries(projects)) {
        if (!projVal || typeof projVal !== "object" || Array.isArray(projVal)) continue;
        const normProj = normalizePosix(realpathSafe(projPath)).toLowerCase();
        if (normProj !== normalizedWs) continue;
        const projMcp = (projVal as Record<string, unknown>).mcpServers;
        if (projMcp && typeof projMcp === "object" && !Array.isArray(projMcp)) {
          for (const [key, entry] of Object.entries(projMcp as Record<string, unknown>)) {
            if (entry && typeof entry === "object" && !Array.isArray(entry)) {
              addMcpServer({
                serverKey: key,
                host: "claude-code",
                scope: "workspace",
                configPath: filePath,
                rawEntry: entry as Record<string, unknown>,
              });
            }
          }
        }
      }
    }
  };

  // --- 1. WORKSPACE DISCOVERY (all 4+1 ecosystems) ---
  // Antigravity workspace
  addRule(path.join(workspaceRoot, "GEMINI.md"), "antigravity", "workspace");
  for (const dirName of [".agents", ".agent"]) {
    const base = path.join(workspaceRoot, dirName);
    for (const f of listFilesShallow(path.join(base, "rules"), [".md"])) {
      addRule(f, "antigravity", "workspace");
    }
    for (const f of listSkillFiles(path.join(base, "skills"))) {
      addSkill(f, "antigravity", "workspace");
    }
    inspectMcpJsonFile(path.join(base, "mcp_config.json"), "antigravity", "workspace");
  }

  // Claude Code workspace
  addRule(path.join(workspaceRoot, "CLAUDE.md"), "claude-code", "workspace");
  addRule(path.join(workspaceRoot, "CLAUDE.local.md"), "claude-code", "workspace");
  addRule(path.join(workspaceRoot, ".claude", "CLAUDE.md"), "claude-code", "workspace");
  for (const f of listFilesShallow(path.join(workspaceRoot, ".claude", "rules"), [".md"])) {
    addRule(f, "claude-code", "workspace");
  }
  for (const f of listSkillFiles(path.join(workspaceRoot, ".claude", "skills"))) {
    addSkill(f, "claude-code", "workspace");
  }
  inspectMcpJsonFile(path.join(workspaceRoot, ".mcp.json"), "claude-code", "workspace");

  // Cursor workspace
  addRule(path.join(workspaceRoot, ".cursorrules"), "cursor", "workspace");
  for (const f of listFilesShallow(path.join(workspaceRoot, ".cursor", "rules"), [".md", ".mdc"])) {
    addRule(f, "cursor", "workspace");
  }
  for (const f of listSkillFiles(path.join(workspaceRoot, ".cursor", "skills"))) {
    addSkill(f, "cursor", "workspace");
  }
  inspectMcpJsonFile(path.join(workspaceRoot, ".cursor", "mcp.json"), "cursor", "workspace");

  // Codex / Shared AGENTS.md workspace
  addRule(path.join(workspaceRoot, "AGENTS.md"), "codex", "workspace");
  addRule(path.join(workspaceRoot, "AGENTS.override.md"), "codex", "workspace");
  const wsCodexToml = path.join(workspaceRoot, ".codex", "config.toml");
  if (fs.existsSync(wsCodexToml)) {
    const read = safeReadText(wsCodexToml);
    if (read) {
      for (const srv of parseCodexTomlMcpServers(read.content)) {
        addMcpServer({
          serverKey: srv.name,
          host: "codex",
          scope: "workspace",
          configPath: wsCodexToml,
          rawEntry: { command: srv.command, args: srv.args, url: srv.url, enabled: srv.enabled },
        });
      }
    }
  }

  // Copilot (+1 workspace bonus)
  addRule(path.join(workspaceRoot, ".github", "copilot-instructions.md"), "copilot", "workspace");
  for (const f of listFilesShallow(path.join(workspaceRoot, ".github", "instructions"), [".md"])) {
    addRule(f, "copilot", "workspace");
  }

  // Also check if workspace itself is a plugin repo (root plugin.json + rules/ + skills/ + mcp_config.json)
  if (fs.existsSync(path.join(workspaceRoot, "plugin.json"))) {
    const pRead = safeReadText(path.join(workspaceRoot, "plugin.json"));
    const parsedPlugin = pRead ? parseJsoncWithError(pRead.content) : undefined;
    const pName =
      parsedPlugin?.value && typeof parsedPlugin.value.name === "string"
        ? parsedPlugin.value.name
        : path.basename(workspaceRoot);
    for (const f of listFilesShallow(path.join(workspaceRoot, "rules"), [".md"])) {
      addRule(f, "antigravity", "workspace", pName);
    }
    for (const f of listSkillFiles(path.join(workspaceRoot, "skills"))) {
      addSkill(f, "antigravity", "workspace", pName);
    }
    inspectMcpJsonFile(path.join(workspaceRoot, "mcp_config.json"), "antigravity", "workspace", pName);
  }

  // --- 2. GLOBAL DISCOVERY (skipped in --workspace-only CI mode) ---
  if (!workspaceOnly) {
    // Antigravity global
    const geminiConfigDir = path.join(homeDir, ".gemini", "config");
    addRule(path.join(homeDir, ".gemini", "GEMINI.md"), "antigravity", "global");
    for (const f of listFilesShallow(path.join(geminiConfigDir, "rules"), [".md"])) {
      addRule(f, "antigravity", "global");
    }
    for (const f of listSkillFiles(path.join(geminiConfigDir, "skills"))) {
      addSkill(f, "antigravity", "global");
    }
    inspectMcpJsonFile(path.join(geminiConfigDir, "mcp_config.json"), "antigravity", "global");

    const pluginsDir = path.join(geminiConfigDir, "plugins");
    try {
      const pluginEntries = fs.readdirSync(pluginsDir, { withFileTypes: true });
      for (const entry of pluginEntries) {
        if (!entry.isDirectory()) continue;
        const pDir = path.join(pluginsDir, entry.name);
        const pJsonPath = path.join(pDir, "plugin.json");
        if (!fs.existsSync(pJsonPath)) continue;
        const pRead = safeReadText(pJsonPath);
        const parsedP = pRead ? parseJsoncWithError(pRead.content) : undefined;
        const pName =
          parsedP?.value && typeof parsedP.value.name === "string" ? parsedP.value.name : entry.name;
        for (const f of listFilesShallow(path.join(pDir, "rules"), [".md"])) {
          addRule(f, "antigravity", "plugin", pName);
        }
        for (const f of listSkillFiles(path.join(pDir, "skills"))) {
          addSkill(f, "antigravity", "plugin", pName);
        }
        inspectMcpJsonFile(path.join(pDir, "mcp_config.json"), "antigravity", "plugin", pName);
      }
    } catch {
      // No global Antigravity plugins dir
    }

    // Claude Code global
    const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
      ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
      : path.join(homeDir, ".claude");
    addRule(path.join(claudeDir, "CLAUDE.md"), "claude-code", "global");
    for (const f of listFilesShallow(path.join(claudeDir, "rules"), [".md"])) {
      addRule(f, "claude-code", "global");
    }
    for (const f of listSkillFiles(path.join(claudeDir, "skills"))) {
      addSkill(f, "claude-code", "global");
    }
    inspectMcpJsonFile(path.join(homeDir, ".claude.json"), "claude-code", "global");
    inspectMcpJsonFile(path.join(claudeDir, "mcp.json"), "claude-code", "global");

    // Cursor global
    const cursorDir = path.join(homeDir, ".cursor");
    for (const f of listFilesShallow(path.join(cursorDir, "rules"), [".md", ".mdc"])) {
      addRule(f, "cursor", "global");
    }
    inspectMcpJsonFile(path.join(cursorDir, "mcp.json"), "cursor", "global");

    // Codex global
    const codexDir = env.CODEX_HOME?.trim()
      ? path.resolve(env.CODEX_HOME.trim())
      : path.join(homeDir, ".codex");
    addRule(path.join(codexDir, "AGENTS.md"), "codex", "global");
    for (const f of listSkillFiles(path.join(codexDir, "skills"))) {
      addSkill(f, "codex", "global");
    }
    const globalCodexToml = path.join(codexDir, "config.toml");
    if (fs.existsSync(globalCodexToml)) {
      const read = safeReadText(globalCodexToml);
      if (read) {
        for (const srv of parseCodexTomlMcpServers(read.content)) {
          addMcpServer({
            serverKey: srv.name,
            host: "codex",
            scope: "global",
            configPath: globalCodexToml,
            rawEntry: { command: srv.command, args: srv.args, url: srv.url, enabled: srv.enabled },
          });
        }
      }
    }
  }

  return {
    workspaceRoot,
    homeDir,
    workspaceOnly,
    rules,
    skills,
    mcpServers,
    configIssues,
    hostsDetected: Array.from(hostsDetected),
  };
}
