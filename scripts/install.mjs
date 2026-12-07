#!/usr/bin/env node
// Thin wrapper forwarding to dist/cli.mjs install/uninstall
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, "..", "dist", "cli.mjs");
const args = process.argv.slice(2);
if (args.length === 0 || (args[0] !== "install" && args[0] !== "uninstall")) {
  process.argv = [process.argv[0], process.argv[1], "install", ...args];
}
await import(pathToFileURL(cliPath).href);
