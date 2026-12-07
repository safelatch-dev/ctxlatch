import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveHomeDir } from "../config.js";
import { parseJsoncSafe } from "../discover/parse.js";

export type InstallHostTarget = "antigravity" | "claude-code" | "cursor" | "all";

export interface InstallResult {
  host: string;
  action: "installed" | "uninstalled" | "skipped";
  targetPath: string;
  message: string;
}

const PLUGIN_COPY_ITEMS = [
  "plugin.json",
  "hooks.json",
  "mcp_config.json",
  "server.json",
  "package.json",
  "LICENSE",
  "dist",
  "rules",
  "scripts",
  "assets",
];

function resolvePackageRoot(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // Works both from dist/cli.mjs (../) and src/cli/install-plugin.ts (../../)
  const cand1 = path.resolve(here, "..");
  if (fs.existsSync(path.join(cand1, "plugin.json"))) return cand1;
  return path.resolve(here, "..", "..");
}

function copyRecursive(src: string, dest: string): void {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function isCtxLatchHookCommand(cmd: unknown): boolean {
  return typeof cmd === "string" && /ctxlatch/i.test(cmd);
}

function installAntigravity(homeDir: string): InstallResult {
  const pkgRoot = resolvePackageRoot();
  const destDir = path.join(homeDir, ".gemini", "config", "plugins", "ctxlatch");
  fs.mkdirSync(destDir, { recursive: true });

  for (const item of PLUGIN_COPY_ITEMS) {
    const src = path.join(pkgRoot, item);
    if (!fs.existsSync(src)) continue;
    copyRecursive(src, path.join(destDir, item));
  }

  return {
    host: "antigravity",
    action: "installed",
    targetPath: destDir,
    message:
      `Installed CtxLatch plugin files to ${destDir} without modifying ~/.gemini/config/config.json. ` +
      `Enable or manage via Antigravity UI: [CtxLatch](customization://ctxlatch)`,
  };
}

function uninstallAntigravity(homeDir: string): InstallResult {
  const destDir = path.join(homeDir, ".gemini", "config", "plugins", "ctxlatch");
  if (!fs.existsSync(destDir)) {
    return {
      host: "antigravity",
      action: "skipped",
      targetPath: destDir,
      message: "CtxLatch is not installed in ~/.gemini/config/plugins/ctxlatch.",
    };
  }
  fs.rmSync(destDir, { recursive: true, force: true });
  return {
    host: "antigravity",
    action: "uninstalled",
    targetPath: destDir,
    message: `Removed ${destDir} without touching ~/.gemini/config/config.json.`,
  };
}

function resolveHookScriptPath(homeDir: string): string {
  const installedHook = path.join(homeDir, ".gemini", "config", "plugins", "ctxlatch", "scripts", "hook.mjs");
  if (fs.existsSync(installedHook)) return installedHook;
  return path.join(resolvePackageRoot(), "scripts", "hook.mjs");
}

function installClaudeCode(homeDir: string, env: NodeJS.ProcessEnv): InstallResult {
  const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
    ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
    : path.join(homeDir, ".claude");
  const settingsPath = path.join(claudeDir, "settings.json");
  fs.mkdirSync(claudeDir, { recursive: true });

  const settings: Record<string, unknown> = fs.existsSync(settingsPath)
    ? parseJsoncSafe(fs.readFileSync(settingsPath, "utf8")) ?? {}
    : {};

  const hooksObj =
    settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks)
      ? ({ ...(settings.hooks as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const existingList = Array.isArray(hooksObj.SessionStart) ? [...hooksObj.SessionStart] : [];
  const filtered = existingList.filter((entry) => {
    if (!entry || typeof entry !== "object") return true;
    const obj = entry as Record<string, unknown>;
    if (isCtxLatchHookCommand(obj.command)) return false;
    if (Array.isArray(obj.hooks) && obj.hooks.some((h) => h && isCtxLatchHookCommand((h as Record<string, unknown>).command))) {
      return false;
    }
    return true;
  });

  const hookPath = resolveHookScriptPath(homeDir).replace(/\\/g, "/");
  filtered.push({
    hooks: [
      {
        type: "command",
        command: `node "${hookPath}" claude-session-start`,
        timeout: 5,
      },
    ],
  });

  hooksObj.SessionStart = filtered;
  settings.hooks = hooksObj;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");

  return {
    host: "claude-code",
    action: "installed",
    targetPath: settingsPath,
    message: `Registered CtxLatch SessionStart hook in ${settingsPath} (all existing hooks preserved).`,
  };
}

function uninstallClaudeCode(homeDir: string, env: NodeJS.ProcessEnv): InstallResult {
  const claudeDir = env.CLAUDE_CONFIG_DIR?.trim()
    ? path.resolve(env.CLAUDE_CONFIG_DIR.trim())
    : path.join(homeDir, ".claude");
  const settingsPath = path.join(claudeDir, "settings.json");
  if (!fs.existsSync(settingsPath)) {
    return {
      host: "claude-code",
      action: "skipped",
      targetPath: settingsPath,
      message: "Claude Code settings.json not found.",
    };
  }
  const settings = parseJsoncSafe(fs.readFileSync(settingsPath, "utf8")) ?? {};
  const hooksObj =
    settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks)
      ? ({ ...(settings.hooks as Record<string, unknown>) } as Record<string, unknown>)
      : undefined;
  if (hooksObj && Array.isArray(hooksObj.SessionStart)) {
    hooksObj.SessionStart = hooksObj.SessionStart.filter((entry) => {
      if (!entry || typeof entry !== "object") return true;
      const obj = entry as Record<string, unknown>;
      if (isCtxLatchHookCommand(obj.command)) return false;
      if (Array.isArray(obj.hooks) && obj.hooks.some((h) => h && isCtxLatchHookCommand((h as Record<string, unknown>).command))) {
        return false;
      }
      return true;
    });
    settings.hooks = hooksObj;
    fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
  }
  return {
    host: "claude-code",
    action: "uninstalled",
    targetPath: settingsPath,
    message: `Removed CtxLatch hook entries from ${settingsPath} (other hooks preserved).`,
  };
}

function installCursor(homeDir: string): InstallResult {
  const cursorDir = path.join(homeDir, ".cursor");
  const hooksPath = path.join(cursorDir, "hooks.json");
  fs.mkdirSync(cursorDir, { recursive: true });

  const cfg: Record<string, unknown> = fs.existsSync(hooksPath)
    ? parseJsoncSafe(fs.readFileSync(hooksPath, "utf8")) ?? { version: 1, hooks: {} }
    : { version: 1, hooks: {} };

  if (typeof cfg.version !== "number") cfg.version = 1;
  const hooksObj =
    cfg.hooks && typeof cfg.hooks === "object" && !Array.isArray(cfg.hooks)
      ? ({ ...(cfg.hooks as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const existing = Array.isArray(hooksObj.sessionStart) ? [...hooksObj.sessionStart] : [];
  const filtered = existing.filter(
    (e) => !(e && typeof e === "object" && isCtxLatchHookCommand((e as Record<string, unknown>).command)),
  );
  const hookPath = resolveHookScriptPath(homeDir).replace(/\\/g, "/");
  filtered.push({ command: `node "${hookPath}" cursor-session-start` });

  hooksObj.sessionStart = filtered;
  cfg.hooks = hooksObj;
  fs.writeFileSync(hooksPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");

  return {
    host: "cursor",
    action: "installed",
    targetPath: hooksPath,
    message: `Registered CtxLatch sessionStart hook in ${hooksPath} (existing hooks preserved).`,
  };
}

function uninstallCursor(homeDir: string): InstallResult {
  const hooksPath = path.join(homeDir, ".cursor", "hooks.json");
  if (!fs.existsSync(hooksPath)) {
    return {
      host: "cursor",
      action: "skipped",
      targetPath: hooksPath,
      message: "Cursor hooks.json not found.",
    };
  }
  const cfg = parseJsoncSafe(fs.readFileSync(hooksPath, "utf8")) ?? {};
  const hooksObj =
    cfg.hooks && typeof cfg.hooks === "object" && !Array.isArray(cfg.hooks)
      ? ({ ...(cfg.hooks as Record<string, unknown>) } as Record<string, unknown>)
      : undefined;
  if (hooksObj && Array.isArray(hooksObj.sessionStart)) {
    hooksObj.sessionStart = hooksObj.sessionStart.filter(
      (e) => !(e && typeof e === "object" && isCtxLatchHookCommand((e as Record<string, unknown>).command)),
    );
    cfg.hooks = hooksObj;
    fs.writeFileSync(hooksPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  }
  return {
    host: "cursor",
    action: "uninstalled",
    targetPath: hooksPath,
    message: `Removed CtxLatch entries from ${hooksPath} (other hooks preserved).`,
  };
}

export function runInstall(
  host: InstallHostTarget = "antigravity",
  env: NodeJS.ProcessEnv = process.env,
): InstallResult[] {
  const homeDir = resolveHomeDir(env);
  const results: InstallResult[] = [];
  if (host === "antigravity" || host === "all") results.push(installAntigravity(homeDir));
  if (host === "claude-code" || host === "all") results.push(installClaudeCode(homeDir, env));
  if (host === "cursor" || host === "all") results.push(installCursor(homeDir));
  return results;
}

export function runUninstall(
  host: InstallHostTarget = "antigravity",
  env: NodeJS.ProcessEnv = process.env,
): InstallResult[] {
  const homeDir = resolveHomeDir(env);
  const results: InstallResult[] = [];
  if (host === "antigravity" || host === "all") results.push(uninstallAntigravity(homeDir));
  if (host === "claude-code" || host === "all") results.push(uninstallClaudeCode(homeDir, env));
  if (host === "cursor" || host === "all") results.push(uninstallCursor(homeDir));
  return results;
}
