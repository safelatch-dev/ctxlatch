import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJsoncSafe } from "./discover/parse.js";
import type { CtxLatchConfig, WorkspaceProfileSpec } from "./types.js";

export const CTXLATCH_VERSION = "0.1.0";

export function realpathSafe(targetPath: string): string {
  try {
    const fn = fs.realpathSync.native ?? fs.realpathSync;
    return fn(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

export function normalizePosix(p: string): string {
  return p.replace(/\\/g, "/");
}

export function resolveHomeDir(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.CTXLATCH_HOME?.trim();
  if (override) return realpathSafe(override);
  const candidate = env.USERPROFILE?.trim() || env.HOME?.trim() || os.homedir();
  return realpathSafe(candidate);
}

export function resolveDataDir(
  env: NodeJS.ProcessEnv = process.env,
  homeDir = resolveHomeDir(env),
): string {
  const explicit = env.CTXLATCH_DATA_DIR?.trim() || env.PLUGIN_DATA?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir, ".ctxlatch");
}

export function resolveAntigravityAppDataDir(
  env: NodeJS.ProcessEnv = process.env,
  homeDir = resolveHomeDir(env),
): string {
  const explicit = env.ANTIGRAVITY_APPDATA_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir, ".gemini", "antigravity");
}

export function DEFAULT_PROFILES(): Record<string, WorkspaceProfileSpec> {
  return {
    full: {
      description: "Enable all configured workspace MCP servers and rules.",
      disableMcpServers: [],
    },
    minimal: {
      description: "Disable heavy workspace MCP servers (browser/design/db/cloud) for fast coding turns.",
      disableMcpServers: ["playwright", "puppeteer", "chrome-devtools", "figma", "canva", "postgres", "supabase", "github", "jira", "linear", "notion", "sentry"],
    },
    frontend: {
      description: "Keep UI/browser/design MCPs active; disable backend DB and infra MCPs.",
      disableMcpServers: ["postgres", "mysql", "sqlite", "supabase", "kubernetes", "docker", "aws", "terraform"],
    },
    backend: {
      description: "Keep database/API/repo MCPs active; disable heavy browser and design MCPs.",
      disableMcpServers: ["playwright", "puppeteer", "chrome-devtools", "figma", "canva", "storybook"],
    },
  };
}

function mergeProfileMap(
  base: Record<string, WorkspaceProfileSpec>,
  incoming: unknown,
): Record<string, WorkspaceProfileSpec> {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return base;
  const out = { ...base };
  for (const [key, val] of Object.entries(incoming as Record<string, unknown>)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    out[key] = {
      description: typeof obj.description === "string" ? obj.description : undefined,
      disableMcpServers: Array.isArray(obj.disableMcpServers)
        ? obj.disableMcpServers.filter((x): x is string => typeof x === "string")
        : undefined,
      enableMcpServers: Array.isArray(obj.enableMcpServers)
        ? obj.enableMcpServers.filter((x): x is string => typeof x === "string")
        : undefined,
      disableRuleFiles: Array.isArray(obj.disableRuleFiles)
        ? obj.disableRuleFiles.filter((x): x is string => typeof x === "string")
        : undefined,
    };
  }
  return out;
}

export function loadCtxLatchConfig(
  workspaceRoot: string,
  dataDir: string,
): CtxLatchConfig {
  const base: CtxLatchConfig = {
    profiles: DEFAULT_PROFILES(),
    ignoreRules: [],
    ignorePaths: [],
  };

  const candidates = [
    path.join(dataDir, "config.json"),
    path.join(workspaceRoot, ".agents", "ctxlatch.json"),
    path.join(workspaceRoot, ".ctxlatch.json"),
  ];

  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = parseJsoncSafe(fs.readFileSync(file, "utf8"));
      if (!parsed) continue;
      if (typeof parsed.maxStartupTokens === "number" && parsed.maxStartupTokens >= 0) {
        base.maxStartupTokens = parsed.maxStartupTokens;
      }
      if (typeof parsed.activeProfile === "string" && parsed.activeProfile.trim()) {
        base.activeProfile = parsed.activeProfile.trim();
      }
      if (parsed.profiles) {
        base.profiles = mergeProfileMap(base.profiles, parsed.profiles);
      }
      if (Array.isArray(parsed.ignoreRules)) {
        base.ignoreRules = Array.from(
          new Set([
            ...base.ignoreRules,
            ...parsed.ignoreRules.filter((x): x is string => typeof x === "string"),
          ]),
        );
      }
      if (Array.isArray(parsed.ignorePaths)) {
        base.ignorePaths = Array.from(
          new Set([
            ...base.ignorePaths,
            ...parsed.ignorePaths.filter((x): x is string => typeof x === "string"),
          ]),
        );
      }
    } catch {
      // Ignore malformed optional user config here; doctor reports JSON errors directly.
    }
  }

  return base;
}

export function toRelativeSafe(rootDir: string, absPath: string): string {
  const rel = normalizePosix(path.relative(rootDir, absPath));
  if (!rel || rel.startsWith("..")) {
    return normalizePosix(absPath);
  }
  return rel;
}
