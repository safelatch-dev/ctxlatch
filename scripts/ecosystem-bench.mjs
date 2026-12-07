import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";

const cliPath = path.resolve("dist", "cli.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ctxlatch-bench-"));

function writeText(p, c) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, c, "utf8");
}

// 1. Benign corpus (10 fixtures -> target 0 FP)
let benignFp = 0;
const latencies = [];
for (let i = 0; i < 10; i++) {
  const ws = path.join(root, `benign-${i}`);
  writeText(path.join(ws, "src", "app.ts"), `export const v = ${i};\n`);
  writeText(
    path.join(ws, "AGENTS.md"),
    `# Repo ${i}\nUse \`@types/node\` and [app](src/app.ts). Email dev@example.com.\n\`\`\`\nsrc/fake-in-fence.ts\n\`\`\`\n`,
  );
  writeText(
    path.join(ws, ".mcp.json"),
    JSON.stringify({ mcpServers: { context7: { command: "npx", args: ["-y", "@upstash/context7-mcp"] } } }),
  );
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [cliPath, "xray", "--workspace", ws, "--workspace-only", "--json"], {
    encoding: "utf8",
  });
  latencies.push(performance.now() - t0);
  const rep = JSON.parse(res.stdout);
  const healthIssues = rep.findings.filter((f) => f.track === "health");
  if (healthIssues.length > 0) benignFp++;
}

// 2. Rot corpus (10 fixtures -> target 10/10 TP)
let rotTp = 0;
for (let i = 0; i < 10; i++) {
  const ws = path.join(root, `rot-${i}`);
  if (i % 2 === 0) {
    writeText(path.join(ws, "CLAUDE.md"), `Refer to [removed](src/deleted-${i}.ts)\n`);
  } else {
    writeText(path.join(ws, ".agents", "rules", "broken.md"), "---\nglobs:\n  - src/**/*.ts\n---\nRule\n");
  }
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [cliPath, "xray", "--workspace", ws, "--workspace-only", "--json"], {
    encoding: "utf8",
  });
  latencies.push(performance.now() - t0);
  const rep = JSON.parse(res.stdout);
  if (rep.findings.some((f) => f.track === "health")) rotTp++;
}

latencies.sort((a, b) => a - b);
const p50 = latencies[Math.floor(latencies.length * 0.5)];
const p95 = latencies[Math.floor(latencies.length * 0.95)];

console.log(`Benign FP Rate : ${benignFp}/10 (${(benignFp * 10).toFixed(1)}%)`);
console.log(`Rot TP Rate    : ${rotTp}/10 (${(rotTp * 10).toFixed(1)}%)`);
console.log(`CLI Latency    : p50=${p50.toFixed(1)}ms, p95=${p95.toFixed(1)}ms (Node ${process.version}, ${process.platform})`);

fs.rmSync(root, { recursive: true, force: true });
if (benignFp > 0 || rotTp < 10) process.exit(1);
