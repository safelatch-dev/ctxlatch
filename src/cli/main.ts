import fs from "node:fs";
import path from "node:path";
import {
  CTXLATCH_VERSION,
  loadCtxLatchConfig,
  resolveDataDir,
  resolveHomeDir,
} from "../config.js";
import { discoverAll } from "../discover/index.js";
import { runXRay } from "../doctor/index.js";
import {
  formatXRayMarkdown,
  formatXRaySarif,
  formatXRayTable,
  shouldFailOn,
} from "../doctor/report.js";
import { listBackups, undoBackup } from "../profile/backup.js";
import {
  slimWorkspaceCandidates,
  slimWorkspaceRule,
  switchWorkspaceProfile,
} from "../profile/manager.js";
import { probeStdioServers } from "../profiler/probe.js";
import {
  runInstall,
  runUninstall,
  type InstallHostTarget,
} from "./install-plugin.js";

function parseArgs(argv: string[]) {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags.set(token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith("-")) {
          flags.set(key, next);
          i++;
        } else {
          flags.set(key, true);
        }
      }
    } else if (token === "-v") {
      flags.set("version", true);
    } else if (token === "-h") {
      flags.set("help", true);
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function getStringFlag(flags: Map<string, string | boolean>, key: string): string | undefined {
  const v = flags.get(key);
  return typeof v === "string" ? v : undefined;
}

function getBoolFlag(flags: Map<string, string | boolean>, key: string): boolean {
  const v = flags.get(key);
  return v === true || v === "true" || v === "1";
}

function printHelp(): void {
  console.log(`CtxLatch v${CTXLATCH_VERSION} — Turn-0 Context Budget X-Ray, Rule-Rot Linter & Workspace Profile Switchboard

Usage:
  ctxlatch [xray] [options]          Zero-install offline X-Ray across Antigravity, Claude Code, Cursor & Codex
  ctxlatch probe [options]           Opt-in sandboxed stdio MCP tools/list measurement (cached locally)
  ctxlatch profile list              List workspace profiles and active profile
  ctxlatch profile use <name>        Preview or switch workspace MCP profile (--apply to write with backup)
  ctxlatch slim [file]               Preview or convert heavy always-on rules to progressive loading (--apply)
  ctxlatch undo [backupId]           Revert the latest (or specified) CtxLatch backup (--dry-run | --list)
  ctxlatch install [--host <h>]      Install plugin / SessionStart hooks (antigravity | claude-code | cursor | all)
  ctxlatch uninstall [--host <h>]    Remove only CtxLatch plugin / hook entries

Common Options:
  --workspace <dir>                  Workspace root to inspect (default: cwd)
  --workspace-only                   Inspect workspace configs only (CI / PR mode)
  --json | --md | --sarif            Output format for xray
  --out-sarif <file>                 Write SARIF 2.1.0 report to disk
  --out-md <file>                    Write Markdown summary to disk
  --max-tokens <N>                   Optional Turn-0 token budget gate (C004)
  --fail-on <high|medium|low|none>   Exit with code 2 on health findings at or above severity
  --apply                            Apply workspace mutations (creates SHA-256 backup first)
  --version | -v                     Show version
  --help | -h                        Show help`);
}

function parseHostTarget(raw?: string): InstallHostTarget {
  const norm = (raw ?? "antigravity").trim().toLowerCase();
  if (norm === "claude-code" || norm === "claude") return "claude-code";
  if (norm === "cursor") return "cursor";
  if (norm === "all") return "all";
  return "antigravity";
}

async function main(): Promise<void> {
  const { positional, flags } = parseArgs(process.argv.slice(2));

  if (getBoolFlag(flags, "version")) {
    console.log(CTXLATCH_VERSION);
    return;
  }
  if (getBoolFlag(flags, "help")) {
    printHelp();
    return;
  }

  const cmd = (positional[0] ?? "xray").toLowerCase();
  const workspaceRoot = path.resolve(getStringFlag(flags, "workspace") ?? process.cwd());
  const homeDir = resolveHomeDir(process.env);
  const dataDir = resolveDataDir(process.env, homeDir);

  if (cmd === "xray" || cmd === "doctor" || cmd === "audit" || cmd === "check") {
    const workspaceOnly = getBoolFlag(flags, "workspace-only");
    const maxTokStr = getStringFlag(flags, "max-tokens");
    const maxStartupTokens = maxTokStr ? Number.parseInt(maxTokStr, 10) : undefined;
    const report = runXRay({
      workspaceRoot,
      homeDir,
      dataDir,
      workspaceOnly,
      maxStartupTokens: Number.isFinite(maxStartupTokens) ? maxStartupTokens : undefined,
    });

    const outSarif = getStringFlag(flags, "out-sarif");
    if (outSarif) {
      fs.mkdirSync(path.dirname(path.resolve(outSarif)), { recursive: true });
      fs.writeFileSync(path.resolve(outSarif), formatXRaySarif(report), "utf8");
    }
    const outMd = getStringFlag(flags, "out-md");
    if (outMd) {
      fs.mkdirSync(path.dirname(path.resolve(outMd)), { recursive: true });
      fs.writeFileSync(path.resolve(outMd), formatXRayMarkdown(report), "utf8");
    }

    if (getBoolFlag(flags, "json")) {
      process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    } else if (getBoolFlag(flags, "sarif")) {
      process.stdout.write(formatXRaySarif(report));
    } else if (getBoolFlag(flags, "md")) {
      process.stdout.write(formatXRayMarkdown(report) + "\n");
    } else {
      process.stdout.write(formatXRayTable(report) + "\n");
    }

    const failOn = getStringFlag(flags, "fail-on");
    if (failOn && shouldFailOn(report, failOn)) {
      process.exitCode = 2;
    }
    return;
  }

  if (cmd === "probe") {
    const workspaceOnly = getBoolFlag(flags, "workspace-only");
    const onlyServer = getStringFlag(flags, "server");
    const timeoutStr = getStringFlag(flags, "timeout");
    const timeoutMs = timeoutStr ? Number.parseInt(timeoutStr, 10) : 5000;
    const disc = discoverAll({ workspaceRoot, homeDir, dataDir, workspaceOnly });
    const outcomes = await probeStdioServers(disc.mcpServers, dataDir, {
      timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 5000,
      onlyServer,
    });

    if (getBoolFlag(flags, "json")) {
      process.stdout.write(JSON.stringify({ probed: outcomes }, null, 2) + "\n");
      return;
    }
    if (outcomes.length === 0) {
      console.log("No eligible local stdio MCP servers found to probe.");
      return;
    }
    for (const o of outcomes) {
      if (o.ok) {
        console.log(
          `[OK]   ${o.serverKey} (${o.host}): ${o.toolCount} tools, ${o.totalTokens.toLocaleString()} tokens (${o.durationMs}ms) — cached`,
        );
      } else {
        console.log(`[SKIP] ${o.serverKey} (${o.host}): ${o.error} (${o.durationMs}ms)`);
      }
    }
    return;
  }

  if (cmd === "profile") {
    const sub = (positional[1] ?? "list").toLowerCase();
    const cfg = loadCtxLatchConfig(workspaceRoot, dataDir);
    if (sub === "list") {
      if (getBoolFlag(flags, "json")) {
        process.stdout.write(JSON.stringify({ activeProfile: cfg.activeProfile, profiles: cfg.profiles }, null, 2) + "\n");
        return;
      }
      console.log(`Active workspace profile: ${cfg.activeProfile ?? "(none)"}`);
      for (const [name, spec] of Object.entries(cfg.profiles)) {
        const mark = cfg.activeProfile === name ? "*" : " ";
        console.log(` ${mark} ${name.padEnd(12)} ${spec.description ?? ""}`);
      }
      return;
    }
    if (sub === "use") {
      const targetName = positional[2];
      if (!targetName) {
        console.error("Usage: ctxlatch profile use <profileName> [--apply]");
        process.exitCode = 1;
        return;
      }
      const apply = getBoolFlag(flags, "apply");
      const res = switchWorkspaceProfile({ workspaceRoot, profileName: targetName, apply, dataDir, homeDir });
      if (getBoolFlag(flags, "json")) {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
        if (!res.ok) process.exitCode = 1;
        return;
      }
      if (!res.ok) {
        console.error(res.error);
        process.exitCode = 1;
        return;
      }
      console.log(res.applied ? `Applied profile "${res.profile}" (backup: ${res.backupId})` : `Dry-run preview for profile "${res.profile}" (pass --apply to write):`);
      for (const c of res.changes) {
        console.log(`  [${c.action}] ${c.relPath} — ${c.summary}`);
      }
      for (const t of res.toggledServers) {
        console.log(`    ${t.disabled ? "disable" : "enable "} ${t.server} (${t.file})`);
      }
      if (res.note) console.log(`Note: ${res.note}`);
      return;
    }
    console.error(`Unknown profile subcommand: ${sub}. Use "list" or "use <name>".`);
    process.exitCode = 1;
    return;
  }

  if (cmd === "slim") {
    const targetFile = positional[1];
    const apply = getBoolFlag(flags, "apply");
    const globs = getStringFlag(flags, "globs");
    const res = targetFile
      ? slimWorkspaceRule({ workspaceRoot, targetFile, globs, apply, dataDir, homeDir })
      : slimWorkspaceCandidates({ workspaceRoot, apply, dataDir, homeDir });

    if (getBoolFlag(flags, "json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (!res.ok) {
      console.error(res.error);
      process.exitCode = 1;
      return;
    }
    if (res.changes.length === 0) {
      console.log("No large workspace always-on rules (>= 1,200 tokens without globs) found to slim.");
      return;
    }
    console.log(
      res.applied
        ? `Slimmed ${res.changes.length} rule(s) (~${res.totalEstimatedSavedTokens.toLocaleString()} tokens/turn saved; backup: ${res.backupId}):`
        : `Dry-run slim preview (~${res.totalEstimatedSavedTokens.toLocaleString()} tokens/turn reclaimable; pass --apply to write):`,
    );
    for (const c of res.changes) {
      console.log(`  [${c.action}] ${c.relPath} — ${c.summary} (-${c.estimatedSavedTokens.toLocaleString()} tok)`);
    }
    return;
  }

  if (cmd === "undo") {
    if (getBoolFlag(flags, "list")) {
      const list = listBackups(dataDir, workspaceRoot);
      if (getBoolFlag(flags, "json")) {
        process.stdout.write(JSON.stringify(list, null, 2) + "\n");
        return;
      }
      if (list.length === 0) {
        console.log("No backups recorded for this workspace.");
        return;
      }
      for (const b of list) {
        console.log(`  ${b.id}  ${b.createdAt}  [${b.action}] ${b.summary} (${b.files.length} file(s))`);
      }
      return;
    }

    const backupId = positional[1];
    const dryRun = getBoolFlag(flags, "dry-run");
    const res = undoBackup({ dataDir, workspaceRoot, backupId, dryRun });
    if (getBoolFlag(flags, "json")) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (!res.ok) {
      console.error(res.error);
      process.exitCode = 1;
      return;
    }
    console.log(
      dryRun
        ? `Dry-run undo preview for ${res.backupId} (${res.summary}):`
        : `Restored backup ${res.backupId} (${res.summary}):`,
    );
    for (const f of res.restoredFiles) console.log(`  [restore] ${f}`);
    for (const f of res.removedNewFiles) console.log(`  [remove ] ${f}`);
    return;
  }

  if (cmd === "install") {
    const host = parseHostTarget(getStringFlag(flags, "host"));
    const results = runInstall(host);
    for (const r of results) console.log(`[${r.host}] ${r.message}`);
    return;
  }

  if (cmd === "uninstall") {
    const host = parseHostTarget(getStringFlag(flags, "host"));
    const results = runUninstall(host);
    for (const r of results) console.log(`[${r.host}] ${r.message}`);
    return;
  }

  console.error(`Unknown command: ${cmd}. Run "ctxlatch --help" for usage.`);
  process.exitCode = 1;
}

void main();
