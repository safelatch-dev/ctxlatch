// End-to-end SessionStart hook latency benchmark across healthy (0-token silent) and rot workspaces.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { spawnSync } from "node:child_process";

const hookScript = path.resolve("scripts", "hook.mjs");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "ctxlatch-hook-bench-"));
const cleanWs = path.join(root, "clean");
const rotWs = path.join(root, "rot");
fs.mkdirSync(cleanWs, { recursive: true });
fs.mkdirSync(rotWs, { recursive: true });
fs.writeFileSync(path.join(cleanWs, "AGENTS.md"), "# Clean workspace\nNo broken links.\n", "utf8");
fs.writeFileSync(path.join(rotWs, "AGENTS.md"), "See [missing](src/removed-module.ts)\n", "utf8");

function benchMode(label, ws, mode, iterations) {
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    const res = spawnSync(process.execPath, [hookScript, mode], {
      input: JSON.stringify({ cwd: ws }),
      encoding: "utf8",
      env: { ...process.env, CTXLATCH_HOME: path.join(root, "home"), CTXLATCH_DATA_DIR: path.join(root, "data") },
    });
    times.push(performance.now() - t0);
    if (res.status !== 0) {
      throw new Error(`${label} failed with exit ${res.status}: ${res.stderr}`);
    }
    const parsed = JSON.parse(res.stdout.trim());
    if (ws === cleanWs && Object.keys(parsed).length !== 0) {
      throw new Error(`Expected 0-token {} on clean workspace, got: ${res.stdout}`);
    }
    if (ws === rotWs && Object.keys(parsed).length === 0) {
      throw new Error(`Expected warning on rot workspace, got empty {}`);
    }
  }
  times.sort((a, b) => a - b);
  const p50 = times[Math.floor(times.length * 0.5)];
  const p95 = times[Math.floor(times.length * 0.95)];
  const max = times[times.length - 1];
  console.log(`${label.padEnd(28)} n=${iterations}  p50=${p50.toFixed(1)}ms  p95=${p95.toFixed(1)}ms  max=${max.toFixed(1)}ms`);
}

console.log(`CtxLatch Hook Latency Benchmark (Node ${process.version}, ${process.platform})`);
benchMode("antigravity (healthy 0-tok)", cleanWs, "session-start", 15);
benchMode("antigravity (rot warning)", rotWs, "session-start", 15);
benchMode("claude-code (rot warning)", rotWs, "claude-session-start", 10);
benchMode("cursor      (rot warning)", rotWs, "cursor-session-start", 10);

fs.rmSync(root, { recursive: true, force: true });
