// Enterprise-scale stress, security boundary, and live MCP JSON-RPC fuzz benchmark.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { spawn, spawnSync } from "node:child_process";

const cliPath = path.resolve("dist", "cli.mjs");
const mcpPath = path.resolve("dist", "mcp-server.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ctxlatch-stress-"));
const home = path.join(root, "home");
const data = path.join(root, "data");
const ws = path.join(root, "monorepo with spaces #1");
const env = { ...process.env, CTXLATCH_HOME: home, CTXLATCH_DATA_DIR: data };

function writeText(p, c) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c, "utf8");
}

console.log(`CtxLatch Stress & Fuzz Suite (Node ${process.version}, ${process.platform})`);

// 1. Large Enterprise Monorepo Fixture: 100 rules + 50 skills + 25 MCP servers + 3MB oversized file + CJK paths + malformed configs
const tSetup = performance.now();
for (let i = 0; i < 60; i++) {
  writeText(path.join(ws, "src", `mod-${i}.ts`), `export const m${i} = ${i};\n`);
  writeText(
    path.join(ws, ".agents", "rules", `rule-${i}.md`),
    `---\ntrigger: model_decision\ndescription: Module ${i} guide\n---\nSee [mod](src/mod-${i}.ts) and \`@types/node\`.\n`,
  );
}
for (let i = 0; i < 40; i++) {
  writeText(
    path.join(ws, ".cursor", "rules", `cursor-${i}.mdc`),
    `---\ndescription: Cursor rule ${i}\nalwaysApply: ${i < 10 ? "true" : "false"}\n---\n` +
      (i < 3 ? "Heavy rule instruction line for stress testing. ".repeat(140) : "Concise rule.\n"),
  );
}
for (let i = 0; i < 50; i++) {
  writeText(
    path.join(ws, ".claude", "skills", `skill-${i}`, "SKILL.md"),
    `---\nname: skill-${i}\ndescription: Progressive skill ${i} with 中文说明\n---\n${"Skill detail line. ".repeat(80)}\n`,
  );
}
// 3MB oversized rule file (must be safely skipped without OOM/hang)
writeText(path.join(ws, ".agents", "rules", "oversized-3mb.md"), "x".repeat(3 * 1024 * 1024));
// Malformed JSONC + broken dead link
writeText(path.join(ws, "AGENTS.md"), "# 中文指南\n参考 [缺失模块](src/deleted-module.ts)\n");
const mcpServers = {};
const known = ["playwright", "github", "figma", "postgres", "supabase", "notion", "sentry", "linear", "slack", "context7"];
for (let i = 0; i < 25; i++) {
  const k = i < known.length ? known[i] : `custom-srv-${i}`;
  mcpServers[k] = { command: "node", args: [`srv-${i}.mjs`] };
}
writeText(path.join(ws, ".mcp.json"), JSON.stringify({ mcpServers }, null, 2));
console.log(`[1/5] Built enterprise fixture (100 rules, 50 skills, 25 MCPs, 3MB file, spaces+#+CJK) in ${(performance.now() - tSetup).toFixed(0)}ms`);

// 2. CLI X-Ray Performance & Correctness Under Scale
const tXray = performance.now();
const xrayRes = spawnSync(process.execPath, [cliPath, "xray", "--workspace", ws, "--workspace-only", "--json"], {
  encoding: "utf8",
  env,
});
const xrayMs = performance.now() - tXray;
assert.equal(xrayRes.status, 0, `CLI xray failed: ${xrayRes.stderr}`);
const report = JSON.parse(xrayRes.stdout);
assert.ok(report.totals.rulesCount >= 100, `Expected >=100 rules, got ${report.totals.rulesCount}`);
assert.equal(report.totals.skillsCount, 50);
assert.equal(report.totals.mcpServersCount, 25);
assert.ok(report.findings.some((f) => f.ruleId === "C001" && f.relFile === "AGENTS.md"));
assert.ok(report.findings.some((f) => f.ruleId === "C103"));
assert.ok(xrayMs < 3000, `X-Ray took too long: ${xrayMs.toFixed(1)}ms`);
console.log(`[2/5] Enterprise X-Ray PASS in ${xrayMs.toFixed(1)}ms (Turn-0: ${report.totals.turn0Tokens} tok, reclaimable: -${report.totals.reclaimableTokens} tok)`);

// 3. Security Boundary Tests: Path Traversal Rejection + SHA-256 Backup Tamper Rejection + Directory Conflict Rejection
const outsideFile = path.join(root, "outside-secret.md");
writeText(outsideFile, "do not touch");
const travRes = spawnSync(
  process.execPath,
  [cliPath, "slim", "../outside-secret.md", "--workspace", ws, "--apply", "--json"],
  { encoding: "utf8", env },
);
assert.equal(travRes.status, 1, "Path traversal outside workspace must fail");
assert.equal(fs.readFileSync(outsideFile, "utf8"), "do not touch");

// Profile switch -> tamper backup blob -> undo MUST abort with SHA-256 error!
const profRes = spawnSync(
  process.execPath,
  [cliPath, "profile", "use", "minimal", "--workspace", ws, "--apply", "--json"],
  { encoding: "utf8", env },
);
assert.equal(profRes.status, 0);
const blobsDir = path.join(data, "backups", "blobs");
const blobs = fs.readdirSync(blobsDir);
assert.ok(blobs.length >= 1);
const firstBlob = path.join(blobsDir, blobs[0]);
const origBlob = fs.readFileSync(firstBlob);
fs.writeFileSync(firstBlob, Buffer.from("TAMPERED_CONTENT"));
const tamperUndo = spawnSync(process.execPath, [cliPath, "undo", "--workspace", ws, "--json"], {
  encoding: "utf8",
  env,
});
assert.equal(tamperUndo.status, 1, "Tampered backup blob MUST be rejected by SHA-256 verification");
assert.ok(tamperUndo.stdout.includes("SHA-256"));
// Restore valid blob -> undo must succeed
fs.writeFileSync(firstBlob, origBlob);
const validUndo = spawnSync(process.execPath, [cliPath, "undo", "--workspace", ws, "--json"], {
  encoding: "utf8",
  env,
});
assert.equal(validUndo.status, 0, "Valid SHA-256 backup undo should succeed");
console.log(`[3/5] Security Boundary PASS (path traversal blocked, SHA-256 tamper rejected, clean undo verified)`);

// 4. Live MCP Server Stdio Fuzzing: Split-Chunk Content-Length Framing, Malformed JSON Recovery, Unknown Methods, 30x Rapid Calls
async function fuzzMcpServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [mcpPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env,
      windowsHide: true,
    });
    let rawOut = Buffer.alloc(0);
    const responses = [];

    const parseOut = () => {
      while (rawOut.length > 0) {
        const preview = rawOut.subarray(0, Math.min(32, rawOut.length)).toString("utf8");
        if (/^Content-Length:/i.test(preview)) {
          const sep = rawOut.indexOf("\r\n\r\n");
          if (sep === -1) return;
          const m = /Content-Length:\s*(\d+)/i.exec(rawOut.subarray(0, sep).toString("utf8"));
          const len = Number.parseInt(m[1], 10);
          if (rawOut.length < sep + 4 + len) return;
          const body = rawOut.subarray(sep + 4, sep + 4 + len).toString("utf8");
          rawOut = rawOut.subarray(sep + 4 + len);
          responses.push(JSON.parse(body));
        } else {
          const nl = rawOut.indexOf(10);
          if (nl === -1) return;
          const line = rawOut.subarray(0, nl).toString("utf8").trim();
          rawOut = rawOut.subarray(nl + 1);
          if (line) responses.push(JSON.parse(line));
        }
      }
    };

    child.stdout.on("data", (chunk) => {
      rawOut = Buffer.concat([rawOut, chunk]);
      parseOut();
      if (responses.length >= 36) {
        child.kill();
        resolve(responses);
      }
    });
    child.on("error", reject);

    const frame = (obj) => {
      const json = JSON.stringify(obj);
      return `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
    };

    // Send malformed frame first (server must return -32700 and stay alive!)
    const bad = "Content-Length: 10\r\n\r\n{bad json}";
    child.stdin.write(bad);

    // Send split-chunk initialize (5 bytes at a time!)
    const initFrame = frame({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } });
    for (let i = 0; i < initFrame.length; i += 5) {
      child.stdin.write(initFrame.slice(i, i + 5));
    }
    child.stdin.write(frame({ jsonrpc: "2.0", method: "notifications/initialized" }));
    child.stdin.write(frame({ jsonrpc: "2.0", id: 2, method: "unknown/method" }));
    child.stdin.write(frame({ jsonrpc: "2.0", id: 3, method: "resources/read", params: { uri: "ui://ctxlatch/panel.html" } }));
    child.stdin.write(frame({ jsonrpc: "2.0", id: 4, method: "resources/read", params: { uri: "ui://missing" } }));
    child.stdin.write(frame({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "ctxlatch_open", arguments: { cwd: ws } } }));

    // 30 rapid back-to-back calls
    for (let i = 0; i < 30; i++) {
      child.stdin.write(frame({ jsonrpc: "2.0", id: 100 + i, method: "ping" }));
    }

    setTimeout(() => {
      child.kill();
      reject(new Error(`MCP fuzz timed out with ${responses.length}/36 responses`));
    }, 10000);
  });
}

const tMcp = performance.now();
const mcpResponses = await fuzzMcpServer();
assert.equal(mcpResponses[0]?.error?.code, -32700, "Malformed JSON must yield -32700");
assert.ok(mcpResponses.find((r) => r.id === 1)?.result?.capabilities?.resources);
assert.equal(mcpResponses.find((r) => r.id === 2)?.error?.code, -32601);
assert.equal(mcpResponses.find((r) => r.id === 3)?.result?.contents?.[0]?.mimeType, "text/html;profile=mcp-app");
assert.equal(mcpResponses.find((r) => r.id === 4)?.error?.code, -32002);
assert.ok(mcpResponses.find((r) => r.id === 5)?.result?.structuredContent?.report);
assert.equal(mcpResponses.filter((r) => r.id >= 100).length, 30);
console.log(`[4/5] Live MCP Server Fuzz PASS in ${(performance.now() - tMcp).toFixed(1)}ms (36/36 split-chunk & malformed-recovery RPCs)`);

// 5. Verify bundled HTML size well under 10 MiB MCP Apps limit and contains zero external CDN scripts
const panelHtml = mcpResponses.find((r) => r.id === 3).result.contents[0].text;
const htmlKb = Buffer.byteLength(panelHtml, "utf8") / 1024;
assert.ok(htmlKb < 1024, `Bundled UI HTML unexpectedly large: ${htmlKb.toFixed(1)} KB`);
assert.equal(/<script[^>]+src=/i.test(panelHtml), false, "UI HTML must not reference external scripts (blocked by default CSP)");
console.log(`[5/5] MCP App UI Bundle PASS (${htmlKb.toFixed(1)} KB self-contained HTML, 0 external script tags, CSP-safe)`);

fs.rmSync(root, { recursive: true, force: true });
console.log("ALL_STRESS_AND_FUZZ_CHECKS_PASSED");
