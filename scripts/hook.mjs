#!/usr/bin/env node
// CtxLatch SessionStart entrypoint wrapper (zero dependencies, silent when healthy)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pluginRoot = path.resolve(__dirname, "..");
const manifestPath = path.join(pluginRoot, "plugin.json");
const bundlePath = path.join(pluginRoot, "dist", "hook.mjs");

let validRoot = false;
try {
  if (fs.existsSync(manifestPath) && fs.existsSync(bundlePath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    validRoot = Boolean(manifest && manifest.name === "ctxlatch");
  }
} catch {
  validRoot = false;
}

if (!validRoot) {
  process.stdout.write("{}\n");
} else {
  try {
    await import(pathToFileURL(bundlePath).href);
  } catch {
    process.stdout.write("{}\n");
  }
}
