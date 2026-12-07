import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { runInstall, runUninstall } from "../src/cli/install-plugin.js";
import { runXRay } from "../src/doctor/index.js";
import { formatXRaySarif, shouldFailOn } from "../src/doctor/report.js";
import { evaluateSessionStart } from "../src/hook/handler.js";
import {
  handleJsonRpcMessage,
  PANEL_MIME_TYPE,
  PANEL_RESOURCE_URI,
} from "../src/mcp/core.js";
import { listBackups, undoBackup } from "../src/profile/backup.js";
import { slimWorkspaceCandidates, switchWorkspaceProfile } from "../src/profile/manager.js";
import { probeStdioServers } from "../src/profiler/probe.js";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeText(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

describe("CtxLatch Discovery, Zero-FP Doctor & Diet", () => {
  it("achieves 0 false positives on valid multi-host configs with @scope/pkg, emails, code blocks, and placeholders", () => {
    const root = makeTempDir("ctxlatch-benign-");
    const home = path.join(root, "home");
    const ws = path.join(root, "ws");
    const data = path.join(root, "data");

    writeText(path.join(ws, "src", "index.ts"), "export const ok = true;\n");
    writeText(
      path.join(ws, "AGENTS.md"),
      [
        "# Project Guidelines",
        "Install `@modelcontextprotocol/ext-apps` and `@types/node` as devDependencies.",
        "Contact security@example.com or open [index](src/index.ts).",
        "Example inside fence must be ignored:",
        "```bash",
        "cat src/does-not-exist-in-fence.ts",
        "```",
        "Also ignore placeholders like [demo](<path/to/file.md>) and @playwright/mcp.",
      ].join("\n"),
    );
    writeText(
      path.join(ws, ".agents", "skills", "clean-skill", "SKILL.md"),
      "---\nname: clean-skill\ndescription: Short progressive skill.\n---\nBody text.\n",
    );
    writeText(
      path.join(ws, ".mcp.json"),
      JSON.stringify({ mcpServers: { ctx: { command: "node", args: ["server.mjs"] } } }, null, 2),
    );
    writeText(
      path.join(ws, ".codex", "config.toml"),
      '[mcp_servers.context7]\ncommand = "npx"\nargs = ["-y", "@upstash/context7-mcp"]\n\n[mcp_servers.context7.env]\nAPI_MODE = "read"\n',
    );
    writeText(path.join(ws, ".agents", "mcp_config.json"), "");
    writeText(path.join(ws, ".github", "copilot-instructions.md"), "Follow strict TypeScript.\n");

    // Antigravity on-disk MCP cache
    writeText(
      path.join(home, ".gemini", "antigravity", "mcp", "ctx", "tool_a.json"),
      JSON.stringify({ name: "tool_a", description: "Fast local helper", inputSchema: { type: "object" } }),
    );

    const report = runXRay({ workspaceRoot: ws, homeDir: home, dataDir: data, env: { ...process.env, CTXLATCH_HOME: home, CTXLATCH_DATA_DIR: data, ANTIGRAVITY_APPDATA_DIR: path.join(home, ".gemini", "antigravity") } });

    const healthFindings = report.findings.filter((f) => f.track === "health");
    assert.equal(healthFindings.length, 0, `Expected 0 health findings, got: ${JSON.stringify(healthFindings)}`);
    assert.equal(report.health.score, 100);
    assert.equal(report.health.grade, "A");
    assert.ok(report.hostsDetected.includes("codex"));
    assert.ok(report.hostsDetected.includes("claude-code"));
    assert.ok(report.hostsDetected.includes("copilot"));
    assert.equal(report.mcpServers.filter((m) => m.host === "codex").length, 1, "TOML .env subtable must not count as a second MCP server");
    assert.equal(report.mcpServers.find((m) => m.serverKey === "ctx")?.tokenSource, "host-cache");

    fs.rmSync(root, { recursive: true, force: true });
  });

  it("detects C001 dead links, C002 frontmatter/JSONC errors, C003 duplicates, C004 budget breach, and C101/C102 diet savings", () => {
    const root = makeTempDir("ctxlatch-rot-");
    const home = path.join(root, "home");
    const ws = path.join(root, "ws");
    const data = path.join(root, "data");

    const bigRuleBody = "# Legacy Guide\n" + "Always validate request payloads before writing records. ".repeat(140);
    writeText(path.join(ws, "CLAUDE.md"), "See [old auth](src/deleted-auth.ts) and @src/missing-router.ts\n");
    writeText(path.join(ws, ".agents", "rules", "bad-globs.md"), "---\nglobs:\n  - src/**/*.ts\n---\nRule body.\n");
    writeText(path.join(ws, ".agents", "rules", "huge.md"), bigRuleBody);
    writeText(path.join(ws, ".agents", "rules", "huge-copy.md"), bigRuleBody);
    writeText(path.join(ws, ".agents", "skills", "mismatch-dir", "SKILL.md"), "---\nname: wrong-name\ndescription: test\n---\nHi\n");
    writeText(path.join(ws, ".cursor", "mcp.json"), "{ invalid json");
    writeText(
      path.join(ws, ".mcp.json"),
      JSON.stringify({ mcpServers: { playwright: { command: "npx", args: ["-y", "@playwright/mcp"] } } }),
    );

    const report = runXRay({
      workspaceRoot: ws,
      homeDir: home,
      dataDir: data,
      workspaceOnly: true,
      maxStartupTokens: 5000,
    });

    const ruleIds = new Set(report.findings.map((f) => f.ruleId));
    assert.ok(ruleIds.has("C001"), "Expected C001 dead links");
    assert.ok(ruleIds.has("C002"), "Expected C002 syntax/frontmatter errors");
    assert.ok(ruleIds.has("C003"), "Expected C003 duplicate always-on rule");
    assert.ok(ruleIds.has("C004"), "Expected C004 Turn-0 budget breach");
    assert.ok(ruleIds.has("C101"), "Expected C101 heavy playwright MCP");
    assert.ok(ruleIds.has("C102"), "Expected C102 large always-on rule");
    assert.ok(report.totals.reclaimableTokens > 10000);
    assert.equal(shouldFailOn(report, "high"), true);

    const sarif = JSON.parse(formatXRaySarif(report)) as { version: string; runs: Array<{ results: unknown[] }> };
    assert.equal(sarif.version, "2.1.0");
    assert.ok(sarif.runs[0]!.results.length >= 4);

    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("CtxLatch Profile Switcher, Rule Slimmer & SHA-256 Undo", () => {
  it("supports dry-run, --apply workspace profile switch, rule slimming, and SHA-256 verified undo", () => {
    const root = makeTempDir("ctxlatch-profile-");
    const home = path.join(root, "home");
    const ws = path.join(root, "ws");
    const data = path.join(root, "data");

    const mcpPath = path.join(ws, ".mcp.json");
    const originalMcp = JSON.stringify(
      {
        mcpServers: {
          playwright: { command: "npx", args: ["@playwright/mcp"] },
          context7: { command: "npx", args: ["@upstash/context7-mcp"] },
        },
      },
      null,
      2,
    );
    writeText(mcpPath, originalMcp);

    const hugeRulePath = path.join(ws, ".agents", "rules", "architecture.md");
    const originalRule = "# Architecture Notes\n" + "Detailed module convention and database pattern. ".repeat(150);
    writeText(hugeRulePath, originalRule);

    // Dry-run does not modify disk
    const dry = switchWorkspaceProfile({ workspaceRoot: ws, profileName: "minimal", apply: false, dataDir: data, homeDir: home });
    assert.equal(dry.ok, true);
    assert.equal(dry.applied, false);
    assert.equal(fs.readFileSync(mcpPath, "utf8"), originalMcp);

    // Apply minimal profile
    const applied = switchWorkspaceProfile({ workspaceRoot: ws, profileName: "minimal", apply: true, dataDir: data, homeDir: home });
    assert.equal(applied.ok, true);
    assert.equal(applied.applied, true);
    assert.ok(applied.backupId);
    const updatedMcp = JSON.parse(fs.readFileSync(mcpPath, "utf8")) as { mcpServers: Record<string, { disabled?: boolean }> };
    assert.equal(updatedMcp.mcpServers.playwright?.disabled, true);
    assert.equal(updatedMcp.mcpServers.context7?.disabled, undefined);

    // Slim large always-on rule
    const slimRes = slimWorkspaceCandidates({ workspaceRoot: ws, apply: true, dataDir: data, homeDir: home });
    assert.equal(slimRes.ok, true);
    assert.equal(slimRes.applied, true);
    assert.ok(fs.readFileSync(hugeRulePath, "utf8").includes("trigger: model_decision"));
    assert.equal(listBackups(data, ws).length, 2);

    // Undo slim, then undo profile switch
    const undo1 = undoBackup({ dataDir: data, workspaceRoot: ws });
    assert.equal(undo1.ok, true);
    assert.equal(fs.readFileSync(hugeRulePath, "utf8"), originalRule);

    const undo2 = undoBackup({ dataDir: data, workspaceRoot: ws });
    assert.equal(undo2.ok, true);
    assert.equal(fs.readFileSync(mcpPath, "utf8"), originalMcp);

    fs.rmSync(root, { recursive: true, force: true });
  });
});

describe("CtxLatch Silent SessionStart Hook, MCP App & Installer", () => {
  it("outputs {} (0 tokens) when healthy and concise warning when broken links exist", () => {
    const root = makeTempDir("ctxlatch-hook-");
    const home = path.join(root, "home");
    const ws = path.join(root, "ws");
    const env = { ...process.env, CTXLATCH_HOME: home, CTXLATCH_DATA_DIR: path.join(root, "data") };

    writeText(path.join(ws, "README.md"), "# Clean\n");
    const silent = evaluateSessionStart("session-start", { cwd: ws }, env);
    assert.deepEqual(silent, {});

    writeText(path.join(ws, "AGENTS.md"), "Read [broken](src/nonexistent.ts)\n");
    const agyWarn = evaluateSessionStart("session-start", { cwd: ws }, env);
    assert.equal(typeof agyWarn.systemMessage, "string");
    assert.ok(String(agyWarn.systemMessage).includes("broken rule link"));

    const claudeWarn = evaluateSessionStart("claude-session-start", { cwd: ws }, env) as {
      hookSpecificOutput?: { additionalContext?: string };
    };
    assert.ok(claudeWarn.hookSpecificOutput?.additionalContext?.includes("CtxLatch"));

    const cursorWarn = evaluateSessionStart("cursor-session-start", { cwd: ws }, env) as {
      additional_context?: string;
    };
    assert.ok(cursorWarn.additional_context?.includes("CtxLatch"));

    fs.rmSync(root, { recursive: true, force: true });
  });

  it("serves SEP-1865 ui:// HTML resource, app-only tool visibility, and bundles zero child_process in runtime", async () => {
    const root = makeTempDir("ctxlatch-mcp-");
    const ws = path.join(root, "ws");
    const data = path.join(root, "data");
    fs.mkdirSync(ws, { recursive: true });

    const initResp = handleJsonRpcMessage(
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
      { cwd: ws, dataDir: data },
    ) as { result: { capabilities: { tools?: unknown; resources?: unknown } } };
    assert.ok(initResp.result.capabilities.tools);
    assert.ok(initResp.result.capabilities.resources);

    const listResp = handleJsonRpcMessage(
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      { cwd: ws, dataDir: data },
    ) as { result: { tools: Array<{ name: string; _meta?: Record<string, unknown> }> } };
    const openTool = listResp.result.tools.find((t) => t.name === "ctxlatch_open");
    assert.ok(openTool?._meta?.["com.google.antigravity/ui"]);
    const appWriteTool = listResp.result.tools.find((t) => t.name === "ctxlatch_app_switch_profile");
    assert.deepEqual((appWriteTool?._meta?.ui as { visibility?: string[] })?.visibility, ["app"]);

    const resRead = handleJsonRpcMessage(
      { jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: PANEL_RESOURCE_URI } },
      { cwd: ws, dataDir: data },
    ) as { result: { contents: Array<{ mimeType: string; text: string }> } };
    assert.equal(resRead.result.contents[0]?.mimeType, PANEL_MIME_TYPE);
    assert.ok((resRead.result.contents[0]?.text ?? "").includes("CtxLatch Switchboard"));

    // Verify runtime MCP and Hook bundles contain zero child_process imports
    const mcpBundle = fs.readFileSync(path.resolve("dist", "mcp-server.mjs"), "utf8");
    const hookBundle = fs.readFileSync(path.resolve("dist", "hook.mjs"), "utf8");
    assert.equal(/\bchild_process\b/.test(mcpBundle), false, "dist/mcp-server.mjs must not import child_process");
    assert.equal(/\bchild_process\b/.test(hookBundle), false, "dist/hook.mjs must not import child_process");

    // End-to-end CLI probe test against our own bundled dist/mcp-server.mjs
    const probeResults = await probeStdioServers(
      [
        {
          id: "mcp:self",
          name: "ctxlatch-self",
          serverKey: "ctxlatch-self",
          host: "antigravity",
          scope: "workspace",
          configPath: path.join(ws, ".mcp.json"),
          relConfigPath: ".mcp.json",
          transport: "stdio",
          command: process.execPath,
          args: [path.resolve("dist", "mcp-server.mjs")],
          disabled: false,
          eagerToolsCount: 2,
          lazyToolsCount: 0,
          toolCount: 2,
          turn0Tokens: 290,
          deferredTokens: 0,
          tokenSource: "heuristic",
          probeEligible: true,
        },
      ],
      data,
      { timeoutMs: 5000 },
    );
    assert.equal(probeResults[0]?.ok, true);
    assert.ok((probeResults[0]?.toolCount ?? 0) >= 2);
    assert.ok((probeResults[0]?.totalTokens ?? 0) > 100);

    fs.rmSync(root, { recursive: true, force: true });
  });

  it("installs and uninstalls non-destructively across hosts without clobbering existing SafeLatch hooks", () => {
    const root = makeTempDir("ctxlatch-inst-");
    const home = path.join(root, "home");
    const env = { ...process.env, CTXLATCH_HOME: home };

    const claudeSettingsPath = path.join(home, ".claude", "settings.json");
    writeText(
      claudeSettingsPath,
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "node safelatch-hook.mjs" }] }],
          SessionStart: [{ hooks: [{ type: "command", command: "node existing-hook.mjs" }] }],
        },
      }),
    );

    const installed = runInstall("all", env);
    assert.equal(installed.length, 3);
    assert.ok(fs.existsSync(path.join(home, ".gemini", "config", "plugins", "ctxlatch", "plugin.json")));
    assert.equal(fs.existsSync(path.join(home, ".gemini", "config", "config.json")), false);

    const afterInstall = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8")) as {
      hooks: { PreToolUse: unknown[]; SessionStart: unknown[] };
    };
    assert.equal(afterInstall.hooks.PreToolUse.length, 1);
    assert.equal(afterInstall.hooks.SessionStart.length, 2);

    runUninstall("all", env);
    const afterUninstall = JSON.parse(fs.readFileSync(claudeSettingsPath, "utf8")) as {
      hooks: { PreToolUse: unknown[]; SessionStart: unknown[] };
    };
    assert.equal(afterUninstall.hooks.PreToolUse.length, 1);
    assert.equal(afterUninstall.hooks.SessionStart.length, 1);

    fs.rmSync(root, { recursive: true, force: true });
  });
});
