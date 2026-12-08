#!/usr/bin/env node
// CtxLatch CLI (bundled zero-dependency ESM)


// src/cli/main.ts
import fs8 from "node:fs";
import path8 from "node:path";

// src/config.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// src/discover/parse.ts
function stripJsoncCommentsAndTrailingCommas(raw) {
  const input = raw.replace(/^\uFEFF/, "");
  let withoutComments = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1] ?? "";
    if (inString) {
      withoutComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      withoutComments += ch;
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < input.length && input[i] !== "\n") i++;
      if (i < input.length && input[i] === "\n") withoutComments += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < input.length && !(input[i] === "*" && input[i + 1] === "/")) {
        if (input[i] === "\n") withoutComments += "\n";
        i++;
      }
      i++;
      continue;
    }
    withoutComments += ch;
  }
  let cleaned = "";
  inString = false;
  escaped = false;
  for (let i = 0; i < withoutComments.length; i++) {
    const ch = withoutComments[i];
    if (inString) {
      cleaned += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ",") {
      let j = i + 1;
      while (j < withoutComments.length && /\s/.test(withoutComments[j])) j++;
      if (withoutComments[j] === "}" || withoutComments[j] === "]") continue;
    }
    cleaned += ch;
  }
  return cleaned;
}
function parseJsoncSafe(raw) {
  try {
    const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : void 0;
  } catch {
    return void 0;
  }
}
function parseJsoncWithError(raw) {
  try {
    const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "Root JSON value must be an object." };
    }
    return { value: parsed };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
function parseFrontmatter(raw) {
  const text = raw.replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return {
      hasFrontmatter: false,
      data: {},
      body: text,
      bodyStartLine: 1,
      errors: [],
      globsIsArray: false
    };
  }
  let endIdx = -1;
  for (let i2 = 1; i2 < lines.length; i2++) {
    if (lines[i2].trim() === "---") {
      endIdx = i2;
      break;
    }
  }
  if (endIdx === -1) {
    return {
      hasFrontmatter: true,
      data: {},
      body: text,
      bodyStartLine: 1,
      errors: [{ message: "Unterminated YAML frontmatter block (missing closing ---).", line: 1 }],
      globsIsArray: false
    };
  }
  const data = {};
  const errors = [];
  let globsIsArray = false;
  let i = 1;
  while (i < endIdx) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      i++;
      continue;
    }
    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!match) {
      if (/^\s+/.test(line)) {
        i++;
        continue;
      }
      errors.push({ message: `Malformed frontmatter line: ${trimmed.slice(0, 60)}`, line: i + 1 });
      i++;
      continue;
    }
    const key = match[1];
    let value = match[2].trim();
    if (value === ">-" || value === ">" || value === "|-" || value === "|") {
      const blockLines = [];
      i++;
      while (i < endIdx && (/^\s+/.test(lines[i]) || lines[i].trim() === "")) {
        blockLines.push(lines[i].trim());
        i++;
      }
      data[key] = blockLines.filter(Boolean).join(" ");
      continue;
    }
    if (value === "") {
      const arr = [];
      let j = i + 1;
      while (j < endIdx) {
        const nextLine = lines[j];
        if (!nextLine.trim()) {
          j++;
          continue;
        }
        const itemMatch = /^\s+-\s+(.+)$/.exec(nextLine);
        if (itemMatch) {
          arr.push(stripQuotes(itemMatch[1].trim()));
          j++;
          continue;
        }
        if (/^\s+[A-Za-z0-9_.-]+\s*:/.test(nextLine)) {
          j++;
          continue;
        }
        break;
      }
      if (arr.length > 0) {
        data[key] = arr;
        if (key === "globs") globsIsArray = true;
        i = j;
        continue;
      }
      data[key] = "";
      i++;
      continue;
    }
    if (value.startsWith("[") && value.endsWith("]")) {
      const inner = value.slice(1, -1).trim();
      const parts = inner ? inner.split(",").map((s) => stripQuotes(s.trim())).filter(Boolean) : [];
      data[key] = parts;
      if (key === "globs") globsIsArray = true;
      i++;
      continue;
    }
    if (value === "true") {
      data[key] = true;
    } else if (value === "false") {
      data[key] = false;
    } else {
      data[key] = stripQuotes(value);
    }
    i++;
  }
  return {
    hasFrontmatter: true,
    data,
    body: lines.slice(endIdx + 1).join("\n"),
    bodyStartLine: endIdx + 2,
    errors,
    globsIsArray
  };
}
function stripQuotes(s) {
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2 || s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return s.slice(1, -1);
  }
  return s;
}
function parseCodexTomlMcpServers(raw) {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  const servers = /* @__PURE__ */ new Map();
  let currentName = null;
  for (const rawLine of lines) {
    const line = stripTomlInlineComment(rawLine).trim();
    if (!line) continue;
    const sectionMatch = /^\[(.+)\]$/.exec(line);
    if (sectionMatch) {
      const header = sectionMatch[1].trim();
      const mcpMatch = /^mcp_servers\.["']?([A-Za-z0-9_-]+)["']?$/.exec(header);
      if (mcpMatch) {
        currentName = mcpMatch[1];
        if (!servers.has(currentName)) {
          servers.set(currentName, { name: currentName, enabled: true });
        }
      } else {
        currentName = null;
      }
      continue;
    }
    if (!currentName) continue;
    const srv = servers.get(currentName);
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim();
    if (key === "command") {
      srv.command = stripQuotes(val);
    } else if (key === "url") {
      srv.url = stripQuotes(val);
    } else if (key === "enabled") {
      srv.enabled = val !== "false";
    } else if (key === "disabled") {
      srv.enabled = val !== "true";
    } else if (key === "args" && val.startsWith("[") && val.endsWith("]")) {
      const inner = val.slice(1, -1).trim();
      srv.args = inner ? inner.split(",").map((part) => stripQuotes(part.trim())).filter(Boolean) : [];
    }
  }
  return Array.from(servers.values());
}
function stripTomlInlineComment(line) {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}
function estimateTokens(text) {
  if (!text) return 0;
  let cjkCount = 0;
  let punctCount = 0;
  let asciiCount = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 19968 && code <= 40959 || code >= 13312 && code <= 19903 || code >= 12352 && code <= 12543 || code >= 44032 && code <= 55215) {
      cjkCount++;
    } else if (code === 123 || code === 125 || code === 91 || code === 93 || code === 58 || code === 44 || code === 34 || code === 60 || code === 62) {
      punctCount++;
    } else {
      asciiCount++;
    }
  }
  const estimate = asciiCount / 4 + punctCount / 2.2 + cjkCount / 1.55;
  return Math.max(1, Math.ceil(estimate));
}

// src/config.ts
var CTXLATCH_VERSION = "0.1.0";
function realpathSafe(targetPath) {
  try {
    const fn = fs.realpathSync.native ?? fs.realpathSync;
    return fn(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}
function normalizePosix(p) {
  return p.replace(/\\/g, "/");
}
function resolveHomeDir(env = process.env) {
  const override = env.CTXLATCH_HOME?.trim();
  if (override) return realpathSafe(override);
  const candidate = env.USERPROFILE?.trim() || env.HOME?.trim() || os.homedir();
  return realpathSafe(candidate);
}
function resolveDataDir(env = process.env, homeDir = resolveHomeDir(env)) {
  const explicit = env.CTXLATCH_DATA_DIR?.trim() || env.PLUGIN_DATA?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir, ".ctxlatch");
}
function resolveAntigravityAppDataDir(env = process.env, homeDir = resolveHomeDir(env)) {
  const explicit = env.ANTIGRAVITY_APPDATA_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  return path.join(homeDir, ".gemini", "antigravity");
}
function DEFAULT_PROFILES() {
  return {
    full: {
      description: "Enable all configured workspace MCP servers and rules.",
      disableMcpServers: []
    },
    minimal: {
      description: "Disable heavy workspace MCP servers (browser/design/db/cloud) for fast coding turns.",
      disableMcpServers: ["playwright", "puppeteer", "chrome-devtools", "figma", "canva", "postgres", "supabase", "github", "jira", "linear", "notion", "sentry"]
    },
    frontend: {
      description: "Keep UI/browser/design MCPs active; disable backend DB and infra MCPs.",
      disableMcpServers: ["postgres", "mysql", "sqlite", "supabase", "kubernetes", "docker", "aws", "terraform"]
    },
    backend: {
      description: "Keep database/API/repo MCPs active; disable heavy browser and design MCPs.",
      disableMcpServers: ["playwright", "puppeteer", "chrome-devtools", "figma", "canva", "storybook"]
    }
  };
}
function mergeProfileMap(base, incoming) {
  if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return base;
  const out = { ...base };
  for (const [key, val] of Object.entries(incoming)) {
    if (!val || typeof val !== "object" || Array.isArray(val)) continue;
    const obj = val;
    out[key] = {
      description: typeof obj.description === "string" ? obj.description : void 0,
      disableMcpServers: Array.isArray(obj.disableMcpServers) ? obj.disableMcpServers.filter((x) => typeof x === "string") : void 0,
      enableMcpServers: Array.isArray(obj.enableMcpServers) ? obj.enableMcpServers.filter((x) => typeof x === "string") : void 0,
      disableRuleFiles: Array.isArray(obj.disableRuleFiles) ? obj.disableRuleFiles.filter((x) => typeof x === "string") : void 0
    };
  }
  return out;
}
function loadCtxLatchConfig(workspaceRoot, dataDir) {
  const base = {
    profiles: DEFAULT_PROFILES(),
    ignoreRules: [],
    ignorePaths: []
  };
  const candidates = [
    path.join(dataDir, "config.json"),
    path.join(workspaceRoot, ".agents", "ctxlatch.json"),
    path.join(workspaceRoot, ".ctxlatch.json")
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
          /* @__PURE__ */ new Set([
            ...base.ignoreRules,
            ...parsed.ignoreRules.filter((x) => typeof x === "string")
          ])
        );
      }
      if (Array.isArray(parsed.ignorePaths)) {
        base.ignorePaths = Array.from(
          /* @__PURE__ */ new Set([
            ...base.ignorePaths,
            ...parsed.ignorePaths.filter((x) => typeof x === "string")
          ])
        );
      }
    } catch {
    }
  }
  return base;
}
function toRelativeSafe(rootDir, absPath) {
  const rel = normalizePosix(path.relative(rootDir, absPath));
  if (!rel || rel.startsWith("..")) {
    return normalizePosix(absPath);
  }
  return rel;
}

// src/discover/index.ts
import crypto from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";

// src/profiler/catalog.ts
import fs2 from "node:fs";
import path2 from "node:path";
var MCP_BENCHMARK_CATALOG = [
  { key: "playwright", patterns: [/playwright/i], toolCount: 25, estimatedTokens: 13800 },
  { key: "chrome-devtools", patterns: [/chrome[-_]?devtools/i], toolCount: 26, estimatedTokens: 14200 },
  { key: "puppeteer", patterns: [/puppeteer/i], toolCount: 8, estimatedTokens: 3200 },
  { key: "github", patterns: [/github[-_]?mcp|@modelcontextprotocol\/server-github|\bgithub\b/i], toolCount: 38, estimatedTokens: 18500 },
  { key: "figma", patterns: [/figma/i], toolCount: 16, estimatedTokens: 9600 },
  { key: "canva", patterns: [/canva/i], toolCount: 18, estimatedTokens: 10200 },
  { key: "atlassian", patterns: [/atlassian|jira|confluence/i], toolCount: 28, estimatedTokens: 15400 },
  { key: "linear", patterns: [/\blinear\b/i], toolCount: 22, estimatedTokens: 11200 },
  { key: "notion", patterns: [/notion/i], toolCount: 19, estimatedTokens: 10800 },
  { key: "sentry", patterns: [/sentry/i], toolCount: 18, estimatedTokens: 9400 },
  { key: "supabase", patterns: [/supabase/i], toolCount: 24, estimatedTokens: 12600 },
  { key: "postgres", patterns: [/postgres|pg[-_]?mcp|dbhub/i], toolCount: 9, estimatedTokens: 4400 },
  { key: "sqlite", patterns: [/sqlite/i], toolCount: 6, estimatedTokens: 2400 },
  { key: "cloudflare", patterns: [/cloudflare/i], toolCount: 24, estimatedTokens: 12200 },
  { key: "netlify", patterns: [/netlify/i], toolCount: 16, estimatedTokens: 7800 },
  { key: "stripe", patterns: [/stripe/i], toolCount: 22, estimatedTokens: 11400 },
  { key: "slack", patterns: [/\bslack\b/i], toolCount: 12, estimatedTokens: 5400 },
  { key: "context7", patterns: [/context7/i], toolCount: 2, estimatedTokens: 820 },
  { key: "filesystem", patterns: [/server-filesystem|\bfilesystem\b/i], toolCount: 11, estimatedTokens: 4600 },
  { key: "sequential-thinking", patterns: [/sequential[-_]?thinking/i], toolCount: 1, estimatedTokens: 950 },
  { key: "memory", patterns: [/server-memory|knowledge[-_]?graph/i], toolCount: 9, estimatedTokens: 3100 },
  { key: "brave-search", patterns: [/brave[-_]?search/i], toolCount: 2, estimatedTokens: 920 },
  { key: "firecrawl", patterns: [/firecrawl/i], toolCount: 8, estimatedTokens: 4800 },
  { key: "fetch", patterns: [/server-fetch|mcp-server-fetch/i], toolCount: 1, estimatedTokens: 420 },
  { key: "docker", patterns: [/\bdocker\b/i], toolCount: 14, estimatedTokens: 6400 },
  { key: "kubernetes", patterns: [/kubernetes|k8s/i], toolCount: 18, estimatedTokens: 8900 },
  { key: "aws", patterns: [/aws[-_]?mcp|awslabs/i], toolCount: 20, estimatedTokens: 10500 },
  { key: "databricks", patterns: [/databricks/i], toolCount: 20, estimatedTokens: 10400 },
  { key: "agy-fast", patterns: [/agy-fast/i], toolCount: 5, estimatedTokens: 1650 },
  { key: "safelatch", patterns: [/safelatch/i], toolCount: 4, estimatedTokens: 480 },
  { key: "ctxlatch", patterns: [/ctxlatch/i], toolCount: 2, estimatedTokens: 290 }
];
function lookupMcpCatalog(serverKey, command, args, url) {
  const haystack = [serverKey, command ?? "", ...args ?? [], url ?? ""].join(" ");
  for (const entry of MCP_BENCHMARK_CATALOG) {
    if (entry.patterns.some((re) => re.test(haystack))) {
      return entry;
    }
  }
  return void 0;
}
function readAntigravityMcpCache(appDataDir) {
  const result = /* @__PURE__ */ new Map();
  const mcpRoot = path2.join(appDataDir, "mcp");
  let serverDirs;
  try {
    serverDirs = fs2.readdirSync(mcpRoot, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const dir of serverDirs) {
    if (!dir.isDirectory()) continue;
    const srvPath = path2.join(mcpRoot, dir.name);
    const tools = [];
    let instructionsTokens = 0;
    try {
      const files = fs2.readdirSync(srvPath, { withFileTypes: true });
      for (const f of files) {
        if (!f.isFile()) continue;
        const full = path2.join(srvPath, f.name);
        if (f.name.endsWith(".json")) {
          const raw = fs2.readFileSync(full, "utf8");
          tools.push({
            name: f.name.replace(/\.json$/i, ""),
            tokens: estimateTokens(raw)
          });
        } else if (f.name.toLowerCase() === "instructions.md") {
          instructionsTokens = estimateTokens(fs2.readFileSync(full, "utf8"));
        }
      }
    } catch {
      continue;
    }
    if (tools.length > 0 || instructionsTokens > 0) {
      result.set(dir.name, {
        serverKey: dir.name,
        tools,
        instructionsTokens
      });
    }
  }
  return result;
}
function getProbedCachePath(dataDir) {
  return path2.join(dataDir, "schema-cache.json");
}
function readProbedSchemaCache(dataDir) {
  const file = getProbedCachePath(dataDir);
  if (!fs2.existsSync(file)) return {};
  try {
    const parsed = parseJsoncSafe(fs2.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed.servers !== "object" || !parsed.servers) return {};
    return parsed.servers;
  } catch {
    return {};
  }
}
function writeProbedSchemaCache(dataDir, servers) {
  fs2.mkdirSync(dataDir, { recursive: true });
  const file = getProbedCachePath(dataDir);
  fs2.writeFileSync(
    file,
    JSON.stringify({ version: 1, updatedAt: (/* @__PURE__ */ new Date()).toISOString(), servers }, null, 2) + "\n",
    "utf8"
  );
}

// src/discover/index.ts
var MAX_READ_BYTES = 2 * 1024 * 1024;
function sha256Short(text) {
  return crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
}
function safeReadText(filePath) {
  try {
    const stat = fs3.statSync(filePath);
    if (!stat.isFile() || stat.size > MAX_READ_BYTES) return void 0;
    const content = fs3.readFileSync(filePath, "utf8");
    return { content, sizeBytes: stat.size };
  } catch {
    return void 0;
  }
}
function listFilesShallow(dir, exts) {
  try {
    const entries = fs3.readdirSync(dir, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (exts.some((ext) => entry.name.toLowerCase().endsWith(ext))) {
        out.push(path3.join(dir, entry.name));
      }
    }
    return out.sort();
  } catch {
    return [];
  }
}
function listSkillFiles(skillsRoot) {
  try {
    const entries = fs3.readdirSync(skillsRoot, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const skillFile = path3.join(skillsRoot, entry.name, "SKILL.md");
      if (fs3.existsSync(skillFile)) {
        out.push(skillFile);
      }
    }
    return out.sort();
  } catch {
    return [];
  }
}
function classifyRuleLoadMode(host, filePath, fmData) {
  const rawGlobs = fmData.globs;
  const globs = typeof rawGlobs === "string" && rawGlobs.trim() ? rawGlobs.trim() : Array.isArray(rawGlobs) && rawGlobs.length > 0 ? rawGlobs.join(", ") : void 0;
  if (fmData.enabled === false || fmData.disabled === true) {
    return { loadMode: "disabled", globs };
  }
  const trigger = typeof fmData.trigger === "string" ? fmData.trigger.trim().toLowerCase() : "";
  if (trigger === "model_decision" || trigger === "manual") {
    return { loadMode: "on_demand", globs };
  }
  if (trigger === "glob" || trigger !== "always_on" && globs) {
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
function discoverAll(options = {}) {
  const env = options.env ?? process.env;
  const workspaceRoot = realpathSafe(options.workspaceRoot ?? process.cwd());
  const homeDir = options.homeDir ? realpathSafe(options.homeDir) : resolveHomeDir(env);
  const dataDir = options.dataDir ? path3.resolve(options.dataDir) : resolveDataDir(env, homeDir);
  const agyAppDataDir = resolveAntigravityAppDataDir(env, homeDir);
  const workspaceOnly = Boolean(options.workspaceOnly);
  const rules = [];
  const skills = [];
  const mcpServers = [];
  const configIssues = [];
  const seenRulePaths = /* @__PURE__ */ new Set();
  const seenSkillPaths = /* @__PURE__ */ new Set();
  const seenMcpKeys = /* @__PURE__ */ new Set();
  const hostsDetected = /* @__PURE__ */ new Set();
  const agyMcpCache = workspaceOnly ? /* @__PURE__ */ new Map() : readAntigravityMcpCache(agyAppDataDir);
  const probedCache = readProbedSchemaCache(dataDir);
  const addRule = (filePath, host, scope, pluginName) => {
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
      const desc = typeof fm.data.description === "string" ? fm.data.description : path3.basename(resolved);
      turn0Tokens = estimateTokens(`${path3.basename(resolved)}: ${desc}`);
      deferredTokens = Math.max(0, fullTokens - turn0Tokens);
    }
    const relPath = toRelativeSafe(workspaceRoot, resolved);
    rules.push({
      id: `rule:${host}:${sha256Short(resolved)}`,
      kind: "rule",
      name: pluginName ? `${pluginName}/${path3.basename(resolved)}` : path3.basename(resolved),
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
      contentHash: sha256Short(read.content.trim())
    });
  };
  const addSkill = (filePath, host, scope, pluginName) => {
    const resolved = realpathSafe(filePath);
    const dedupKey = `${host}:${resolved.toLowerCase()}`;
    if (seenSkillPaths.has(dedupKey)) return;
    const read = safeReadText(resolved);
    if (!read) return;
    seenSkillPaths.add(dedupKey);
    hostsDetected.add(host);
    const fm = parseFrontmatter(read.content);
    const folderName = path3.basename(path3.dirname(resolved));
    const skillName = typeof fm.data.name === "string" && fm.data.name.trim() ? fm.data.name.trim() : folderName;
    const desc = typeof fm.data.description === "string" ? fm.data.description : "";
    const fullTokens = estimateTokens(read.content);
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
      contentHash: sha256Short(read.content.trim())
    });
  };
  const addMcpServer = (params) => {
    const { serverKey, host, scope, pluginName, configPath, rawEntry } = params;
    const resolvedConfig = realpathSafe(configPath);
    const dedupKey = `${host}:${scope}:${pluginName ?? ""}:${serverKey}`;
    if (seenMcpKeys.has(dedupKey)) return;
    seenMcpKeys.add(dedupKey);
    hostsDetected.add(host);
    const command = typeof rawEntry.command === "string" ? rawEntry.command : void 0;
    const args = Array.isArray(rawEntry.args) ? rawEntry.args.filter((a) => typeof a === "string") : void 0;
    const url = typeof rawEntry.url === "string" ? rawEntry.url : typeof rawEntry.serverUrl === "string" ? rawEntry.serverUrl : void 0;
    const disabled = rawEntry.disabled === true || rawEntry.enabled === false;
    const transport = command ? "stdio" : url ? url.includes("/sse") ? "sse" : "http" : "unknown";
    const toolsCfg = rawEntry.tools && typeof rawEntry.tools === "object" && !Array.isArray(rawEntry.tools) ? rawEntry.tools : void 0;
    const lazyToolNames = /* @__PURE__ */ new Set();
    const eagerToolNames = /* @__PURE__ */ new Set();
    if (toolsCfg) {
      for (const [tName, tVal] of Object.entries(toolsCfg)) {
        if (tVal && typeof tVal === "object" && !Array.isArray(tVal)) {
          if (tVal.eager === false) lazyToolNames.add(tName);
          if (tVal.eager === true) eagerToolNames.add(tName);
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
    let tokenSource = "heuristic";
    let matchedCatalogKey;
    const hostCacheEntry = agyMcpCache.get(fullAgyKey) ?? agyMcpCache.get(serverKey);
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
      probeEligible: transport === "stdio" && Boolean(command) && !disabled
    });
  };
  const inspectMcpJsonFile = (filePath, host, scope, pluginName) => {
    if (!fs3.existsSync(filePath)) return;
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
        line: 1
      });
      return;
    }
    const serversObj = parsed.value.mcpServers && typeof parsed.value.mcpServers === "object" && !Array.isArray(parsed.value.mcpServers) ? parsed.value.mcpServers : void 0;
    if (serversObj) {
      for (const [key, entry] of Object.entries(serversObj)) {
        if (entry && typeof entry === "object" && !Array.isArray(entry)) {
          addMcpServer({
            serverKey: key,
            host,
            scope,
            pluginName,
            configPath: filePath,
            rawEntry: entry
          });
        }
      }
    }
    if (host === "claude-code" && parsed.value.projects && typeof parsed.value.projects === "object") {
      const projects = parsed.value.projects;
      const normalizedWs = normalizePosix(workspaceRoot).toLowerCase();
      for (const [projPath, projVal] of Object.entries(projects)) {
        if (!projVal || typeof projVal !== "object" || Array.isArray(projVal)) continue;
        const normProj = normalizePosix(realpathSafe(projPath)).toLowerCase();
        if (normProj !== normalizedWs) continue;
        const projMcp = projVal.mcpServers;
        if (projMcp && typeof projMcp === "object" && !Array.isArray(projMcp)) {
          for (const [key, entry] of Object.entries(projMcp)) {
            if (entry && typeof entry === "object" && !Array.isArray(entry)) {
              addMcpServer({
                serverKey: key,
                host: "claude-code",
                scope: "workspace",
                configPath: filePath,
                rawEntry: entry
              });
            }
          }
        }
      }
    }
  };
  addRule(path3.join(workspaceRoot, "GEMINI.md"), "antigravity", "workspace");
  for (const dirName of [".agents", ".agent"]) {
    const base = path3.join(workspaceRoot, dirName);
    for (const f of listFilesShallow(path3.join(base, "rules"), [".md"])) {
      addRule(f, "antigravity", "workspace");
    }
    for (const f of listSkillFiles(path3.join(base, "skills"))) {
      addSkill(f, "antigravity", "workspace");
    }
    inspectMcpJsonFile(path3.join(base, "mcp_config.json"), "antigravity", "workspace");
  }
  addRule(path3.join(workspaceRoot, "CLAUDE.md"), "claude-code", "workspace");
  addRule(path3.join(workspaceRoot, "CLAUDE.local.md"), "claude-code", "workspace");
  addRule(path3.join(workspaceRoot, ".claude", "CLAUDE.md"), "claude-code", "workspace");
  for (const f of listFilesShallow(path3.join(workspaceRoot, ".claude", "rules"), [".md"])) {
    addRule(f, "claude-code", "workspace");
  }
  for (const f of listSkillFiles(path3.join(workspaceRoot, ".claude", "skills"))) {
    addSkill(f, "claude-code", "workspace");
  }
  inspectMcpJsonFile(path3.join(workspaceRoot, ".mcp.json"), "claude-code", "workspace");
  addRule(path3.join(workspaceRoot, ".cursorrules"), "cursor", "workspace");
  for (const f of listFilesShallow(path3.join(workspaceRoot, ".cursor", "rules"), [".md", ".mdc"])) {
    addRule(f, "cursor", "workspace");
  }
  for (const f of listSkillFiles(path3.join(workspaceRoot, ".cursor", "skills"))) {
    addSkill(f, "cursor", "workspace");
  }
  inspectMcpJsonFile(path3.join(workspaceRoot, ".cursor", "mcp.json"), "cursor", "workspace");
  addRule(path3.join(workspaceRoot, "AGENTS.md"), "codex", "workspace");
  addRule(path3.join(workspaceRoot, "AGENTS.override.md"), "codex", "workspace");
  const wsCodexToml = path3.join(workspaceRoot, ".codex", "config.toml");
  if (fs3.existsSync(wsCodexToml)) {
    const read = safeReadText(wsCodexToml);
    if (read) {
      for (const srv of parseCodexTomlMcpServers(read.content)) {
        addMcpServer({
          serverKey: srv.name,
          host: "codex",
          scope: "workspace",
          configPath: wsCodexToml,
          rawEntry: { command: srv.command, args: srv.args, url: srv.url, enabled: srv.enabled }
        });
      }
    }
  }
  addRule(path3.join(workspaceRoot, ".github", "copilot-instructions.md"), "copilot", "workspace");
  for (const f of listFilesShallow(path3.join(workspaceRoot, ".github", "instructions"), [".md"])) {
    addRule(f, "copilot", "workspace");
  }
  if (fs3.existsSync(path3.join(workspaceRoot, "plugin.json"))) {
    const pRead = safeReadText(path3.join(workspaceRoot, "plugin.json"));
    const parsedPlugin = pRead ? parseJsoncWithError(pRead.content) : void 0;
    const pName = parsedPlugin?.value && typeof parsedPlugin.value.name === "string" ? parsedPlugin.value.name : path3.basename(workspaceRoot);
    for (const f of listFilesShallow(path3.join(workspaceRoot, "rules"), [".md"])) {
      addRule(f, "antigravity", "workspace", pName);
    }
    for (const f of listSkillFiles(path3.join(workspaceRoot, "skills"))) {
      addSkill(f, "antigravity", "workspace", pName);
    }
    inspectMcpJsonFile(path3.join(workspaceRoot, "mcp_config.json"), "antigravity", "workspace", pName);
  }
  if (!workspaceOnly) {
    const geminiConfigDir = path3.join(homeDir, ".gemini", "config");
    addRule(path3.join(homeDir, ".gemini", "GEMINI.md"), "antigravity", "global");
    for (const f of listFilesShallow(path3.join(geminiConfigDir, "rules"), [".md"])) {
      addRule(f, "antigravity", "global");
    }
    for (const f of listSkillFiles(path3.join(geminiConfigDir, "skills"))) {
      addSkill(f, "antigravity", "global");
    }
    inspectMcpJsonFile(path3.join(geminiConfigDir, "mcp_config.json"), "antigravity", "global");
    const pluginsDir = path3.join(geminiConfigDir, "plugins");
    try {
      const pluginEntries = fs3.readdirSync(pluginsDir, { withFileTypes: true });
      for (const entry of pluginEntries) {
        if (!entry.isDirectory()) continue;
        const pDir = path3.join(pluginsDir, entry.name);
        const pJsonPath = path3.join(pDir, "plugin.json");
        if (!fs3.existsSync(pJsonPath)) continue;
        const pRead = safeReadText(pJsonPath);
        const parsedP = pRead ? parseJsoncWithError(pRead.content) : void 0;
        const pName = parsedP?.value && typeof parsedP.value.name === "string" ? parsedP.value.name : entry.name;
        for (const f of listFilesShallow(path3.join(pDir, "rules"), [".md"])) {
          addRule(f, "antigravity", "plugin", pName);
        }
        for (const f of listSkillFiles(path3.join(pDir, "skills"))) {
          addSkill(f, "antigravity", "plugin", pName);
        }
        inspectMcpJsonFile(path3.join(pDir, "mcp_config.json"), "antigravity", "plugin", pName);
      }
    } catch {
    }
    const claudeDir = env.CLAUDE_CONFIG_DIR?.trim() ? path3.resolve(env.CLAUDE_CONFIG_DIR.trim()) : path3.join(homeDir, ".claude");
    addRule(path3.join(claudeDir, "CLAUDE.md"), "claude-code", "global");
    for (const f of listFilesShallow(path3.join(claudeDir, "rules"), [".md"])) {
      addRule(f, "claude-code", "global");
    }
    for (const f of listSkillFiles(path3.join(claudeDir, "skills"))) {
      addSkill(f, "claude-code", "global");
    }
    inspectMcpJsonFile(path3.join(homeDir, ".claude.json"), "claude-code", "global");
    inspectMcpJsonFile(path3.join(claudeDir, "mcp.json"), "claude-code", "global");
    const cursorDir = path3.join(homeDir, ".cursor");
    for (const f of listFilesShallow(path3.join(cursorDir, "rules"), [".md", ".mdc"])) {
      addRule(f, "cursor", "global");
    }
    inspectMcpJsonFile(path3.join(cursorDir, "mcp.json"), "cursor", "global");
    const codexDir = env.CODEX_HOME?.trim() ? path3.resolve(env.CODEX_HOME.trim()) : path3.join(homeDir, ".codex");
    addRule(path3.join(codexDir, "AGENTS.md"), "codex", "global");
    for (const f of listSkillFiles(path3.join(codexDir, "skills"))) {
      addSkill(f, "codex", "global");
    }
    const globalCodexToml = path3.join(codexDir, "config.toml");
    if (fs3.existsSync(globalCodexToml)) {
      const read = safeReadText(globalCodexToml);
      if (read) {
        for (const srv of parseCodexTomlMcpServers(read.content)) {
          addMcpServer({
            serverKey: srv.name,
            host: "codex",
            scope: "global",
            configPath: globalCodexToml,
            rawEntry: { command: srv.command, args: srv.args, url: srv.url, enabled: srv.enabled }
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
    hostsDetected: Array.from(hostsDetected)
  };
}

// src/doctor/index.ts
import fs4 from "node:fs";
import path4 from "node:path";
import { fileURLToPath } from "node:url";
var PENALTY = {
  high: 20,
  medium: 10,
  low: 5,
  info: 0
};
var KNOWN_PATH_PREFIXES = [
  "src/",
  "lib/",
  "app/",
  "packages/",
  "apps/",
  "docs/",
  "scripts/",
  "test/",
  "tests/",
  "rules/",
  "skills/",
  "assets/",
  "config/",
  ".agents/",
  ".claude/",
  ".cursor/",
  ".github/",
  "./",
  "../"
];
var PLACEHOLDER_RE = /<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\}|\*|\bexample\b|\bfoo\b|\bbar\b|\bpath\/to\b/i;
function stripFencedCodeAndInlineCode(markdown) {
  const lines = markdown.split(/\r?\n/);
  const result = [];
  let inFence = false;
  let fenceChar = "";
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;
    const cleaned = raw.replace(/`[^`]*`/g, " ");
    result.push({ text: cleaned, line: i + 1 });
  }
  return result;
}
function isPlaceholderPath(candidate) {
  if (!candidate || candidate.length > 220) return true;
  if (PLACEHOLDER_RE.test(candidate)) return true;
  if (/^[a-z]+:\/\//i.test(candidate) && !candidate.toLowerCase().startsWith("file://")) return true;
  if (candidate.startsWith("#") || candidate.startsWith("mailto:")) return true;
  return false;
}
function resolveCandidateFile(rawRef, sourceFile, workspaceRoot) {
  let clean = rawRef.trim().replace(/[),.;:!?]+$/, "");
  clean = clean.replace(/#L?\d+(?:-L?\d+)?$/i, "").replace(/#.*$/, "");
  if (!clean || isPlaceholderPath(clean)) return void 0;
  if (clean.toLowerCase().startsWith("file://")) {
    try {
      return fileURLToPath(clean);
    } catch {
      const stripped = clean.replace(/^file:\/\/\/?/i, "");
      return decodeURIComponent(stripped);
    }
  }
  if (clean.startsWith("./") || clean.startsWith("../")) {
    return path4.resolve(path4.dirname(sourceFile), clean);
  }
  return path4.resolve(workspaceRoot, clean);
}
function extractDeadLocalRefs(item, workspaceRoot) {
  if (item.scope !== "workspace") return [];
  const bodyLines = stripFencedCodeAndInlineCode(item.frontmatter.body);
  const offset = item.frontmatter.bodyStartLine - 1;
  const dead = [];
  const seen = /* @__PURE__ */ new Set();
  const checkRef = (rawRef, line, isMarkdownLink) => {
    const clean = rawRef.trim();
    if (isPlaceholderPath(clean)) return;
    if (!isMarkdownLink) {
      const lower = clean.toLowerCase();
      const hasKnownPrefix = KNOWN_PATH_PREFIXES.some((p) => lower.startsWith(p));
      const hasFileExt = /\.[a-z0-9]{1,8}$/i.test(clean);
      if (!hasKnownPrefix || !hasFileExt) return;
    } else {
      if (!clean.includes("/") && !clean.includes("\\") && !/\.[a-z0-9]{1,8}$/i.test(clean)) {
        return;
      }
    }
    const resolved = resolveCandidateFile(clean, item.filePath, workspaceRoot);
    if (!resolved) return;
    const altResolved = isMarkdownLink && !clean.toLowerCase().startsWith("file://") && !clean.startsWith("./") && !clean.startsWith("../") ? path4.resolve(path4.dirname(item.filePath), clean.replace(/#.*$/, "")) : void 0;
    const exists = fs4.existsSync(resolved) || (altResolved ? fs4.existsSync(altResolved) : false);
    if (!exists) {
      const key = `${line}:${clean}`;
      if (!seen.has(key)) {
        seen.add(key);
        dead.push({ ref: clean, line });
      }
    }
  };
  for (const entry of bodyLines) {
    const lineNo = entry.line + offset;
    const text = entry.text;
    const mdLinkRe = /\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m;
    while ((m = mdLinkRe.exec(text)) !== null) {
      checkRef(m[1], lineNo, true);
    }
    const atPathRe = /(?:^|[\s(])@((?:\.\.?\/|[a-zA-Z0-9_-]+\/)[A-Za-z0-9_./-]+\.[A-Za-z0-9]{1,8})\b/g;
    while ((m = atPathRe.exec(text)) !== null) {
      const candidate = m[1];
      const lower = candidate.toLowerCase();
      if (!KNOWN_PATH_PREFIXES.some((p) => lower.startsWith(p))) continue;
      checkRef(candidate, lineNo, false);
    }
  }
  return dead;
}
function gradeFromScore(score) {
  if (score >= 90) return "A";
  if (score >= 75) return "B";
  if (score >= 60) return "C";
  if (score >= 40) return "D";
  return "F";
}
function runXRay(options = {}) {
  const env = options.env ?? process.env;
  const discovery = discoverAll(options);
  const homeDir = options.homeDir ?? resolveHomeDir(env);
  const dataDir = options.dataDir ?? resolveDataDir(env, homeDir);
  const config = loadCtxLatchConfig(discovery.workspaceRoot, dataDir);
  const ignoredRules = new Set(config.ignoreRules.map((r) => r.toUpperCase()));
  const ignoredPaths = new Set(config.ignorePaths.map((p) => normalizePosix(p).toLowerCase()));
  const isIgnored = (ruleId, relFile) => ignoredRules.has(ruleId.toUpperCase()) || ignoredPaths.has(normalizePosix(relFile).toLowerCase());
  const findings = [];
  for (const issue of discovery.configIssues) {
    if (isIgnored("C002", issue.relPath)) continue;
    findings.push({
      ruleId: "C002",
      track: "health",
      severity: "high",
      penalty: PENALTY.high,
      host: issue.host,
      file: issue.filePath,
      relFile: issue.relPath,
      line: issue.line,
      message: issue.message,
      suggestion: "Fix JSON/JSONC syntax so the host can load this MCP configuration cleanly."
    });
  }
  const allDocs = [...discovery.rules, ...discovery.skills];
  const hashBuckets = /* @__PURE__ */ new Map();
  for (const item of allDocs) {
    if (!isIgnored("C001", item.relPath)) {
      const deadRefs = extractDeadLocalRefs(item, discovery.workspaceRoot);
      for (const dead of deadRefs) {
        findings.push({
          ruleId: "C001",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: dead.line,
          message: `Broken local file reference "${dead.ref}" in ${item.relPath}:${dead.line}`,
          suggestion: "Update or remove this stale file path so agents do not hallucinate deleted files.",
          targetId: item.id
        });
      }
    }
    if (!isIgnored("C002", item.relPath)) {
      for (const fmErr of item.frontmatter.errors) {
        findings.push({
          ruleId: "C002",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: fmErr.line,
          message: `Frontmatter error: ${fmErr.message}`,
          suggestion: "Fix YAML frontmatter delimiters and key/value syntax.",
          targetId: item.id
        });
      }
      if (item.kind === "rule" && item.host === "antigravity" && item.frontmatter.globsIsArray) {
        findings.push({
          ruleId: "C002",
          track: "health",
          severity: "high",
          penalty: PENALTY.high,
          host: item.host,
          file: item.filePath,
          relFile: item.relPath,
          line: 2,
          message: "Antigravity rule frontmatter uses YAML array for `globs`; must be a comma-separated string.",
          suggestion: 'Change `globs` to a single comma-separated string, e.g. `globs: "src/**/*.ts, test/**/*.ts"`.',
          targetId: item.id
        });
      }
      if (item.kind === "skill" && item.frontmatter.hasFrontmatter) {
        const folderName = path4.basename(path4.dirname(item.filePath));
        const fmName = typeof item.frontmatter.data.name === "string" ? item.frontmatter.data.name.trim() : "";
        if (fmName && fmName !== folderName) {
          findings.push({
            ruleId: "C002",
            track: "health",
            severity: "high",
            penalty: PENALTY.high,
            host: item.host,
            file: item.filePath,
            relFile: item.relPath,
            line: 2,
            message: `SKILL.md frontmatter name "${fmName}" does not match folder name "${folderName}".`,
            suggestion: `Set frontmatter \`name: ${folderName}\` or rename the parent folder.`,
            targetId: item.id
          });
        }
      }
    }
    if (item.kind === "rule" && item.loadMode === "always_on" && item.turn0Tokens >= 150) {
      const bucketKey = `${item.host}:${item.contentHash}`;
      const list = hashBuckets.get(bucketKey) ?? [];
      list.push(item);
      hashBuckets.set(bucketKey, list);
    }
    if (item.kind === "rule" && item.loadMode === "always_on" && !item.globs && item.turn0Tokens >= 1200 && !isIgnored("C102", item.relPath)) {
      const progressiveTurn0 = 45;
      const reclaimable = Math.max(0, item.turn0Tokens - progressiveTurn0);
      findings.push({
        ruleId: "C102",
        track: "diet",
        severity: "info",
        penalty: 0,
        reclaimableTokens: reclaimable,
        host: item.host,
        file: item.filePath,
        relFile: item.relPath,
        line: 1,
        message: `Large always-on rule (${item.turn0Tokens.toLocaleString()} tokens) loads on every turn without path globs.`,
        suggestion: item.scope === "workspace" ? `Convert to on-demand SKILL.md or model_decision rule with \`ctxlatch slim --apply\` (reclaims ~${reclaimable.toLocaleString()} tokens/turn).` : `Consider converting to progressive disclosure (reclaims ~${reclaimable.toLocaleString()} tokens/turn).`,
        canAutoSlim: item.scope === "workspace",
        targetId: item.id
      });
    }
  }
  for (const [, dupes] of hashBuckets) {
    if (dupes.length < 2) continue;
    const primary = dupes[0];
    for (let i = 1; i < dupes.length; i++) {
      const dup = dupes[i];
      if (isIgnored("C003", dup.relPath)) continue;
      findings.push({
        ruleId: "C003",
        track: "health",
        severity: "medium",
        penalty: PENALTY.medium,
        reclaimableTokens: dup.turn0Tokens,
        host: dup.host,
        file: dup.filePath,
        relFile: dup.relPath,
        line: 1,
        message: `Duplicate always-on rule content (${dup.turn0Tokens.toLocaleString()} tokens) identical to ${primary.relPath}.`,
        suggestion: "Deduplicate so the same instructions are not injected twice into Turn-0 context.",
        targetId: dup.id
      });
    }
  }
  const eagerToolsByHost = /* @__PURE__ */ new Map();
  for (const srv of discovery.mcpServers) {
    if (!srv.disabled) {
      eagerToolsByHost.set(srv.host, (eagerToolsByHost.get(srv.host) ?? 0) + srv.eagerToolsCount);
    }
    if (!srv.disabled && srv.turn0Tokens >= 4e3 && !isIgnored("C101", srv.relConfigPath)) {
      const reclaimable = Math.round(srv.turn0Tokens * 0.92);
      findings.push({
        ruleId: "C101",
        track: "diet",
        severity: "info",
        penalty: 0,
        reclaimableTokens: reclaimable,
        host: srv.host,
        file: srv.configPath,
        relFile: srv.relConfigPath,
        message: `Heavy MCP server "${srv.name}" adds ~${srv.turn0Tokens.toLocaleString()} tokens (${srv.eagerToolsCount} eager tools, source: ${srv.tokenSource}).`,
        suggestion: srv.scope === "workspace" ? `Switch to a leaner profile (\`ctxlatch profile use minimal --apply\`) when not needed.` : `Consider disabling globally when idle or configuring lazy tools / workspace-scoped profiles.`,
        canAutoSlim: srv.scope === "workspace",
        targetId: srv.id
      });
    }
    if (!srv.disabled && srv.probeEligible && srv.tokenSource === "heuristic" && !isIgnored("C104", srv.relConfigPath)) {
      findings.push({
        ruleId: "C104",
        track: "diet",
        severity: "info",
        penalty: 0,
        host: srv.host,
        file: srv.configPath,
        relFile: srv.relConfigPath,
        message: `Custom stdio MCP "${srv.name}" uses heuristic estimate (~${srv.turn0Tokens.toLocaleString()} tokens).`,
        suggestion: `Run \`ctxlatch probe --server ${srv.serverKey}\` to measure and cache its exact tools/list token size.`,
        targetId: srv.id
      });
    }
  }
  for (const [host, count] of eagerToolsByHost) {
    if (count > 40 && !isIgnored("C103", host)) {
      findings.push({
        ruleId: "C103",
        track: "diet",
        severity: "info",
        penalty: 0,
        host,
        file: discovery.workspaceRoot,
        relFile: ".",
        message: `Host "${host}" loads ${count} eager MCP tools at Turn 0 (threshold: 40), diluting tool-selection accuracy.`,
        suggestion: "Group domain-specific MCP servers into workspace profiles (`minimal` / `frontend` / `backend`)."
      });
    }
  }
  const rulesTokens = discovery.rules.reduce((s, r) => s + r.turn0Tokens, 0);
  const skillsTurn0Tokens = discovery.skills.reduce((s, r) => s + r.turn0Tokens, 0);
  const mcpTokens = discovery.mcpServers.reduce((s, m) => s + m.turn0Tokens, 0);
  const turn0Tokens = rulesTokens + skillsTurn0Tokens + mcpTokens;
  const deferredTokens = discovery.rules.reduce((s, r) => s + r.deferredTokens, 0) + discovery.skills.reduce((s, r) => s + r.deferredTokens, 0) + discovery.mcpServers.reduce((s, m) => s + m.deferredTokens, 0);
  const reclaimByTarget = /* @__PURE__ */ new Map();
  for (const f of findings) {
    if (!f.reclaimableTokens || f.reclaimableTokens <= 0) continue;
    const key = f.targetId ?? `${f.ruleId}:${f.relFile}`;
    reclaimByTarget.set(key, Math.max(reclaimByTarget.get(key) ?? 0, f.reclaimableTokens));
  }
  const reclaimableTokens = Math.min(
    turn0Tokens,
    Array.from(reclaimByTarget.values()).reduce((a, b) => a + b, 0)
  );
  const reclaimablePercent = turn0Tokens > 0 ? Math.round(reclaimableTokens / turn0Tokens * 100) : 0;
  const effectiveBudget = typeof options.maxStartupTokens === "number" && options.maxStartupTokens > 0 ? options.maxStartupTokens : typeof config.maxStartupTokens === "number" && config.maxStartupTokens > 0 ? config.maxStartupTokens : 0;
  if (effectiveBudget > 0 && turn0Tokens > effectiveBudget && !isIgnored("C004", ".")) {
    const over = turn0Tokens - effectiveBudget;
    findings.push({
      ruleId: "C004",
      track: "health",
      severity: "medium",
      penalty: PENALTY.medium,
      host: "shared",
      file: discovery.workspaceRoot,
      relFile: ".",
      message: `Turn-0 startup context (${turn0Tokens.toLocaleString()} tokens) exceeds configured budget of ${effectiveBudget.toLocaleString()} tokens (+${over.toLocaleString()} over).`,
      suggestion: "Run `ctxlatch slim` or switch to a leaner profile to bring startup context within budget."
    });
  }
  const hostMap = /* @__PURE__ */ new Map();
  const ensureHost = (host) => {
    let b = hostMap.get(host);
    if (!b) {
      b = {
        host,
        turn0Tokens: 0,
        deferredTokens: 0,
        reclaimableTokens: 0,
        rulesCount: 0,
        skillsCount: 0,
        mcpServersCount: 0,
        eagerToolCount: 0
      };
      hostMap.set(host, b);
    }
    return b;
  };
  for (const r of discovery.rules) {
    const b = ensureHost(r.host);
    b.turn0Tokens += r.turn0Tokens;
    b.deferredTokens += r.deferredTokens;
    b.rulesCount++;
    b.reclaimableTokens += reclaimByTarget.get(r.id) ?? 0;
  }
  for (const sk of discovery.skills) {
    const b = ensureHost(sk.host);
    b.turn0Tokens += sk.turn0Tokens;
    b.deferredTokens += sk.deferredTokens;
    b.skillsCount++;
  }
  for (const m of discovery.mcpServers) {
    const b = ensureHost(m.host);
    b.turn0Tokens += m.turn0Tokens;
    b.deferredTokens += m.deferredTokens;
    b.mcpServersCount++;
    b.eagerToolCount += m.eagerToolsCount;
    b.reclaimableTokens += reclaimByTarget.get(m.id) ?? 0;
  }
  const byHost = Array.from(hostMap.values()).sort((a, b) => b.turn0Tokens - a.turn0Tokens);
  const leaderboard = [
    ...discovery.mcpServers.map((m) => ({
      id: m.id,
      label: `mcp:${m.name}`,
      kind: "mcp-server",
      host: m.host,
      scope: m.scope,
      loadMode: m.disabled ? "disabled" : m.eagerToolsCount > 0 ? "always_on" : "on_demand",
      turn0Tokens: m.turn0Tokens,
      deferredTokens: m.deferredTokens,
      reclaimableTokens: reclaimByTarget.get(m.id) ?? 0,
      tokenSource: m.tokenSource,
      file: m.configPath,
      relFile: m.relConfigPath,
      canAutoSlim: m.scope === "workspace" && !m.disabled && m.turn0Tokens >= 4e3
    })),
    ...discovery.rules.map((r) => ({
      id: r.id,
      label: r.relPath,
      kind: "rule",
      host: r.host,
      scope: r.scope,
      loadMode: r.loadMode,
      turn0Tokens: r.turn0Tokens,
      deferredTokens: r.deferredTokens,
      reclaimableTokens: reclaimByTarget.get(r.id) ?? 0,
      tokenSource: "exact-file",
      file: r.filePath,
      relFile: r.relPath,
      canAutoSlim: r.scope === "workspace" && r.loadMode === "always_on" && !r.globs && r.turn0Tokens >= 1200
    })),
    ...discovery.skills.map((s) => ({
      id: s.id,
      label: `skill:${s.name}`,
      kind: "skill",
      host: s.host,
      scope: s.scope,
      loadMode: s.loadMode,
      turn0Tokens: s.turn0Tokens,
      deferredTokens: s.deferredTokens,
      reclaimableTokens: 0,
      tokenSource: "exact-file",
      file: s.filePath,
      relFile: s.relPath,
      canAutoSlim: false
    }))
  ].sort((a, b) => b.turn0Tokens - a.turn0Tokens || b.deferredTokens - a.deferredTokens);
  let totalPenalty = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;
  let dietTipsCount = 0;
  for (const f of findings) {
    if (f.track === "health") {
      totalPenalty += f.penalty;
      if (f.severity === "high") highCount++;
      else if (f.severity === "medium") mediumCount++;
      else if (f.severity === "low") lowCount++;
    } else {
      dietTipsCount++;
    }
  }
  const score = Math.max(0, 100 - totalPenalty);
  const grade = gradeFromScore(score);
  return {
    version: CTXLATCH_VERSION,
    generatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    workspaceRoot: discovery.workspaceRoot,
    workspaceOnly: discovery.workspaceOnly,
    hostsDetected: discovery.hostsDetected,
    activeProfile: config.activeProfile,
    availableProfiles: Object.keys(config.profiles),
    totals: {
      turn0Tokens,
      deferredTokens,
      reclaimableTokens,
      reclaimablePercent,
      rulesTokens,
      skillsTurn0Tokens,
      mcpTokens,
      eagerToolCount: discovery.mcpServers.reduce((s, m) => s + m.eagerToolsCount, 0),
      rulesCount: discovery.rules.length,
      skillsCount: discovery.skills.length,
      mcpServersCount: discovery.mcpServers.length
    },
    health: {
      score,
      grade,
      highCount,
      mediumCount,
      lowCount,
      dietTipsCount
    },
    byHost,
    leaderboard,
    findings,
    rules: discovery.rules.map(({ content: _c, ...rest }) => rest),
    skills: discovery.skills.map(({ content: _c, ...rest }) => rest),
    mcpServers: discovery.mcpServers
  };
}

// src/doctor/report.ts
function renderBar(value, max, width = 18) {
  if (max <= 0 || value <= 0) return ".".repeat(width);
  const filled = Math.max(1, Math.min(width, Math.round(value / max * width)));
  return "#".repeat(filled) + ".".repeat(width - filled);
}
function fmtNum(n) {
  return n.toLocaleString("en-US");
}
function formatXRayTable(report) {
  const lines = [];
  lines.push(`CtxLatch v${report.version} \u2014 Turn-0 Context Budget & Rule-Rot X-Ray`);
  lines.push(`Workspace: ${report.workspaceRoot}${report.workspaceOnly ? " (workspace-only)" : ""}`);
  lines.push(
    `Hosts: ${report.hostsDetected.length > 0 ? report.hostsDetected.join(", ") : "none detected"}` + (report.activeProfile ? ` | Active Profile: ${report.activeProfile}` : "")
  );
  lines.push("");
  lines.push(
    `Turn-0 Startup Tax : ${fmtNum(report.totals.turn0Tokens)} tokens (MCP ${fmtNum(report.totals.mcpTokens)} | Rules ${fmtNum(report.totals.rulesTokens)} | Skills meta ${fmtNum(report.totals.skillsTurn0Tokens)})`
  );
  lines.push(
    `Reclaimable Budget : -${fmtNum(report.totals.reclaimableTokens)} tokens/turn (-${report.totals.reclaimablePercent}%) | Deferred (progressive): ${fmtNum(report.totals.deferredTokens)} tokens`
  );
  lines.push(
    `Context Health     : ${report.health.score}/100 (Grade ${report.health.grade}) | Issues: ${report.health.highCount} high, ${report.health.mediumCount} med | Diet tips: ${report.health.dietTipsCount}`
  );
  lines.push("");
  if (report.byHost.length > 0) {
    lines.push("By Host:");
    const maxHostTok = Math.max(...report.byHost.map((h) => h.turn0Tokens), 1);
    for (const h of report.byHost) {
      const bar = renderBar(h.turn0Tokens, maxHostTok, 16);
      lines.push(
        `  ${h.host.padEnd(12)} [${bar}] ${fmtNum(h.turn0Tokens).padStart(7)} tok  (${h.mcpServersCount} mcp / ${h.eagerToolCount} eager tools, ${h.rulesCount} rules, ${h.skillsCount} skills)`
      );
    }
    lines.push("");
  }
  const top = report.leaderboard.filter((e) => e.turn0Tokens > 0).slice(0, 10);
  if (top.length > 0) {
    lines.push("Top Turn-0 Consumers:");
    const maxItemTok = Math.max(...top.map((t) => t.turn0Tokens), 1);
    for (const entry of top) {
      const bar = renderBar(entry.turn0Tokens, maxItemTok, 14);
      const tag = `[${entry.host}/${entry.scope}]`;
      const src = entry.kind === "mcp-server" ? ` (${entry.tokenSource})` : "";
      lines.push(
        `  ${fmtNum(entry.turn0Tokens).padStart(7)} tok [${bar}] ${entry.label} ${tag}${src}`
      );
    }
    lines.push("");
  }
  const healthFindings = report.findings.filter((f) => f.track === "health");
  if (healthFindings.length > 0) {
    lines.push("Health Findings (Instruction Rot & Config Errors):");
    for (const f of healthFindings) {
      const loc = f.line ? `${f.relFile}:${f.line}` : f.relFile;
      lines.push(`  [${f.ruleId}] (${f.severity.toUpperCase()}) ${loc} \u2014 ${f.message}`);
      if (f.suggestion) lines.push(`         -> ${f.suggestion}`);
    }
    lines.push("");
  } else {
    lines.push("Health Findings: 0 structural issues detected (clean config).");
    lines.push("");
  }
  const dietFindings = report.findings.filter((f) => f.track === "diet").slice(0, 8);
  if (dietFindings.length > 0) {
    lines.push("Context Diet Opportunities:");
    for (const f of dietFindings) {
      const save = f.reclaimableTokens ? ` [save ~${fmtNum(f.reclaimableTokens)} tok]` : "";
      lines.push(`  [${f.ruleId}] ${f.message}${save}`);
      if (f.suggestion) lines.push(`         -> ${f.suggestion}`);
    }
  }
  return lines.join("\n");
}
function formatXRayMarkdown(report) {
  const lines = [];
  lines.push(`## CtxLatch Context Budget & Rule-Rot X-Ray (v${report.version})`);
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| :--- | :--- |");
  lines.push(`| **Turn-0 Startup Context** | **${fmtNum(report.totals.turn0Tokens)} tokens** (MCP: ${fmtNum(report.totals.mcpTokens)}, Rules: ${fmtNum(report.totals.rulesTokens)}, Skills meta: ${fmtNum(report.totals.skillsTurn0Tokens)}) |`);
  lines.push(`| **Reclaimable Savings** | **-${fmtNum(report.totals.reclaimableTokens)} tokens/turn (-${report.totals.reclaimablePercent}%)** |`);
  lines.push(`| **Context Health** | **${report.health.score}/100 (Grade ${report.health.grade})** \u2014 ${report.health.highCount} high, ${report.health.mediumCount} medium |`);
  lines.push(`| **Hosts Detected** | ${report.hostsDetected.join(", ") || "none"} |`);
  lines.push("");
  const top = report.leaderboard.filter((e) => e.turn0Tokens > 0).slice(0, 8);
  if (top.length > 0) {
    lines.push("### Top Turn-0 Token Consumers");
    lines.push("| Item | Host | Scope | Mode | Turn-0 Tokens | Source |");
    lines.push("| :--- | :--- | :--- | :--- | ---: | :--- |");
    for (const e of top) {
      lines.push(`| \`${e.label}\` | ${e.host} | ${e.scope} | ${e.loadMode} | ${fmtNum(e.turn0Tokens)} | ${e.tokenSource} |`);
    }
    lines.push("");
  }
  const healthFindings = report.findings.filter((f) => f.track === "health");
  if (healthFindings.length > 0) {
    lines.push("### Instruction-Rot & Config Findings");
    for (const f of healthFindings) {
      const loc = f.line ? `\`${f.relFile}:${f.line}\`` : `\`${f.relFile}\``;
      lines.push(`- **${f.ruleId}** (${f.severity}) ${loc}: ${f.message}`);
    }
    lines.push("");
  }
  return lines.join("\n");
}
function sarifLevel(sev) {
  if (sev === "high") return "error";
  if (sev === "medium") return "warning";
  return "note";
}
function formatXRaySarif(report) {
  const ruleDescriptions = {
    C001: "Broken local file reference in workspace rule or skill",
    C002: "Malformed config JSONC or YAML frontmatter",
    C003: "Duplicate always-on rule injected twice by the same host",
    C004: "Turn-0 startup context exceeds configured token budget",
    C101: "Heavy MCP server schema loaded eagerly at Turn 0",
    C102: "Large always-on rule without path globs",
    C103: "Excessive eager MCP tool count at Turn 0",
    C104: "Custom stdio MCP using heuristic token estimate"
  };
  const healthFindings = report.findings.filter((f) => f.track === "health");
  const usedRuleIds = Array.from(new Set(healthFindings.map((f) => f.ruleId)));
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "CtxLatch",
            version: CTXLATCH_VERSION,
            informationUri: "https://github.com/safelatch-dev/ctxlatch",
            rules: usedRuleIds.map((id) => ({
              id,
              shortDescription: { text: ruleDescriptions[id] ?? id },
              helpUri: "https://github.com/safelatch-dev/ctxlatch#rule--configuration-reference"
            }))
          }
        },
        results: healthFindings.map((f) => ({
          ruleId: f.ruleId,
          level: sarifLevel(f.severity),
          message: { text: f.message + (f.suggestion ? ` ${f.suggestion}` : "") },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: normalizePosix(f.relFile || ".")
                },
                region: {
                  startLine: Math.max(1, f.line ?? 1)
                }
              }
            }
          ]
        }))
      }
    ]
  };
  return JSON.stringify(sarif, null, 2) + "\n";
}
function shouldFailOn(report, failOn) {
  const level = failOn.trim().toLowerCase();
  if (!level || level === "none") return false;
  const rank = { high: 3, medium: 2, low: 1, info: 0 };
  const threshold = rank[level] ?? 3;
  return report.findings.some((f) => f.track === "health" && (rank[f.severity] ?? 0) >= threshold);
}

// src/profile/backup.ts
import crypto2 from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";
var MAX_BACKUPS_PER_WORKSPACE = 25;
function sha256Buffer(buf) {
  return crypto2.createHash("sha256").update(buf).digest("hex");
}
function getBackupDirs(dataDir) {
  const root = path5.join(dataDir, "backups");
  return {
    root,
    blobsDir: path5.join(root, "blobs"),
    indexFile: path5.join(root, "index.json")
  };
}
function loadIndex(dataDir) {
  const { indexFile } = getBackupDirs(dataDir);
  if (!fs5.existsSync(indexFile)) return [];
  try {
    const parsed = JSON.parse(fs5.readFileSync(indexFile, "utf8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
function saveIndex(dataDir, entries) {
  const { root, indexFile } = getBackupDirs(dataDir);
  fs5.mkdirSync(root, { recursive: true });
  fs5.writeFileSync(indexFile, JSON.stringify(entries, null, 2) + "\n", "utf8");
}
function createBackupSnapshot(params) {
  const { dataDir, workspaceRoot, action, summary, targetPaths } = params;
  const resolvedWs = realpathSafe(workspaceRoot);
  const { blobsDir } = getBackupDirs(dataDir);
  fs5.mkdirSync(blobsDir, { recursive: true });
  const id = `bk_${Date.now().toString(36)}_${crypto2.randomBytes(3).toString("hex")}`;
  const files = [];
  const seen = /* @__PURE__ */ new Set();
  for (const rawPath of targetPaths) {
    const absPath = path5.resolve(rawPath);
    const key = absPath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const relPath = toRelativeSafe(resolvedWs, absPath);
    if (fs5.existsSync(absPath) && fs5.statSync(absPath).isFile()) {
      const content = fs5.readFileSync(absPath);
      const hash = sha256Buffer(content);
      const blobFile = `${hash}.blob`;
      const blobPath = path5.join(blobsDir, blobFile);
      if (!fs5.existsSync(blobPath)) {
        fs5.writeFileSync(blobPath, content);
      }
      files.push({ absPath, relPath, existed: true, sha256: hash, blobFile });
    } else {
      files.push({ absPath, relPath, existed: false });
    }
  }
  const entry = {
    id,
    createdAt: (/* @__PURE__ */ new Date()).toISOString(),
    workspaceRoot: resolvedWs,
    action,
    summary,
    files
  };
  const all = loadIndex(dataDir);
  all.unshift(entry);
  let wsCount = 0;
  const trimmed = all.filter((e) => {
    if (normalizePosix(e.workspaceRoot).toLowerCase() === normalizePosix(resolvedWs).toLowerCase()) {
      wsCount++;
      return wsCount <= MAX_BACKUPS_PER_WORKSPACE;
    }
    return true;
  });
  saveIndex(dataDir, trimmed);
  return entry;
}
function listBackups(dataDir, workspaceRoot) {
  const all = loadIndex(dataDir);
  if (!workspaceRoot) return all;
  const normWs = normalizePosix(realpathSafe(workspaceRoot)).toLowerCase();
  return all.filter((e) => normalizePosix(e.workspaceRoot).toLowerCase() === normWs);
}
function undoBackup(params) {
  const { dataDir, workspaceRoot, backupId, dryRun } = params;
  const backups = listBackups(dataDir, workspaceRoot);
  if (backups.length === 0) {
    return {
      ok: false,
      restoredFiles: [],
      removedNewFiles: [],
      error: "No CtxLatch backups recorded for this workspace."
    };
  }
  const target = backupId ? backups.find((b) => b.id === backupId) : backups[0];
  if (!target) {
    return {
      ok: false,
      restoredFiles: [],
      removedNewFiles: [],
      error: `Backup ID "${backupId}" not found for this workspace.`
    };
  }
  const { blobsDir } = getBackupDirs(dataDir);
  const restoredFiles = [];
  const removedNewFiles = [];
  const verifiedBlobs = /* @__PURE__ */ new Map();
  for (const f of target.files) {
    if (!f.existed) continue;
    if (!f.blobFile || !f.sha256) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Backup metadata missing blob hash for ${f.relPath}.`
      };
    }
    const blobPath = path5.join(blobsDir, f.blobFile);
    if (!fs5.existsSync(blobPath)) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Backup blob missing on disk for ${f.relPath}.`
      };
    }
    const buf = fs5.readFileSync(blobPath);
    if (sha256Buffer(buf) !== f.sha256) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `SHA-256 integrity verification failed for ${f.relPath}; aborting undo.`
      };
    }
    verifiedBlobs.set(f.absPath, buf);
  }
  for (const f of target.files) {
    if (fs5.existsSync(f.absPath) && fs5.lstatSync(f.absPath).isDirectory()) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Target path ${f.relPath} is now a directory; refusing to overwrite during undo.`
      };
    }
  }
  for (const f of target.files) {
    if (f.existed) {
      restoredFiles.push(f.relPath);
      if (!dryRun) {
        fs5.mkdirSync(path5.dirname(f.absPath), { recursive: true });
        fs5.writeFileSync(f.absPath, verifiedBlobs.get(f.absPath));
      }
    } else {
      removedNewFiles.push(f.relPath);
      if (!dryRun && fs5.existsSync(f.absPath)) {
        const st = fs5.statSync(f.absPath);
        if (st.isFile()) {
          fs5.unlinkSync(f.absPath);
        }
      }
    }
  }
  if (!dryRun) {
    const all = loadIndex(dataDir).filter((e) => e.id !== target.id);
    saveIndex(dataDir, all);
  }
  return {
    ok: true,
    backupId: target.id,
    summary: target.summary,
    restoredFiles,
    removedNewFiles
  };
}

// src/profile/manager.ts
import fs6 from "node:fs";
import path6 from "node:path";
function isInsideWorkspace(workspaceRoot, targetPath) {
  const ws = normalizePosix(realpathSafe(workspaceRoot)).toLowerCase();
  const wsPrefix = ws.endsWith("/") ? ws : `${ws}/`;
  const resolvedLexical = normalizePosix(path6.resolve(targetPath)).toLowerCase();
  if (resolvedLexical !== ws && !resolvedLexical.startsWith(wsPrefix)) return false;
  const realTarget = fs6.existsSync(targetPath) ? normalizePosix(realpathSafe(targetPath)).toLowerCase() : normalizePosix(path6.join(realpathSafe(path6.dirname(targetPath)), path6.basename(targetPath))).toLowerCase();
  return realTarget === ws || realTarget.startsWith(wsPrefix);
}
function matchesServerPattern(serverKey, patterns) {
  const lower = serverKey.toLowerCase();
  return patterns.some((p) => {
    const norm = p.trim().toLowerCase();
    return norm === "*" || lower === norm || lower.includes(norm);
  });
}
function applyPlannedMutations(params) {
  const { workspaceRoot, dataDir, action, summary, mutations } = params;
  const backup = createBackupSnapshot({
    dataDir,
    workspaceRoot,
    action,
    summary,
    targetPaths: mutations.map((m) => m.filePath)
  });
  for (const m of mutations) {
    fs6.mkdirSync(path6.dirname(m.filePath), { recursive: true });
    fs6.writeFileSync(m.filePath, m.nextContent, "utf8");
  }
  return backup.id;
}
function switchWorkspaceProfile(params) {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);
  const config = loadCtxLatchConfig(workspaceRoot, dataDir);
  const profileName = params.profileName.trim();
  const spec = config.profiles[profileName];
  if (!spec) {
    return {
      ok: false,
      profile: profileName,
      applied: false,
      changes: [],
      toggledServers: [],
      error: `Unknown profile "${profileName}". Available profiles: ${Object.keys(config.profiles).join(", ")}`
    };
  }
  const workspaceMcpConfigs = [
    path6.join(workspaceRoot, ".mcp.json"),
    path6.join(workspaceRoot, ".cursor", "mcp.json"),
    path6.join(workspaceRoot, ".agents", "mcp_config.json")
  ].filter((p) => fs6.existsSync(p));
  const mutations = [];
  const toggledServers = [];
  for (const cfgPath of workspaceMcpConfigs) {
    const raw = fs6.readFileSync(cfgPath, "utf8");
    const parsed = parseJsoncSafe(raw);
    if (!parsed || !parsed.mcpServers || typeof parsed.mcpServers !== "object") continue;
    const servers = parsed.mcpServers;
    let changed = false;
    for (const [srvKey, srvObj] of Object.entries(servers)) {
      if (!srvObj || typeof srvObj !== "object" || Array.isArray(srvObj)) continue;
      let shouldDisable;
      if (spec.enableMcpServers && spec.enableMcpServers.length > 0) {
        shouldDisable = !matchesServerPattern(srvKey, spec.enableMcpServers);
      } else {
        shouldDisable = matchesServerPattern(srvKey, spec.disableMcpServers ?? []);
      }
      const wasDisabled = srvObj.disabled === true;
      if (shouldDisable && !wasDisabled) {
        srvObj.disabled = true;
        changed = true;
        toggledServers.push({ server: srvKey, file: toRelativeSafe(workspaceRoot, cfgPath), disabled: true });
      } else if (!shouldDisable && wasDisabled) {
        delete srvObj.disabled;
        changed = true;
        toggledServers.push({ server: srvKey, file: toRelativeSafe(workspaceRoot, cfgPath), disabled: false });
      }
    }
    if (changed) {
      mutations.push({
        filePath: cfgPath,
        relPath: toRelativeSafe(workspaceRoot, cfgPath),
        action: "update",
        summary: `Applied profile "${profileName}" MCP server toggles`,
        nextContent: JSON.stringify(parsed, null, 2) + "\n"
      });
    }
  }
  const wsCfgPath = path6.join(workspaceRoot, ".agents", "ctxlatch.json");
  const existingWsCfg = fs6.existsSync(wsCfgPath) ? parseJsoncSafe(fs6.readFileSync(wsCfgPath, "utf8")) ?? {} : {};
  if (existingWsCfg.activeProfile !== profileName) {
    const nextWsCfg = { ...existingWsCfg, activeProfile: profileName };
    mutations.push({
      filePath: wsCfgPath,
      relPath: toRelativeSafe(workspaceRoot, wsCfgPath),
      action: fs6.existsSync(wsCfgPath) ? "update" : "create",
      summary: `Set activeProfile to "${profileName}"`,
      nextContent: JSON.stringify(nextWsCfg, null, 2) + "\n"
    });
  }
  let backupId;
  if (params.apply && mutations.length > 0) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: `profile:${profileName}`,
      summary: `Switch workspace profile to ${profileName}`,
      mutations
    });
  }
  return {
    ok: true,
    profile: profileName,
    applied: Boolean(params.apply && mutations.length > 0),
    backupId,
    changes: mutations.map((m) => ({ relPath: m.relPath, action: m.action, summary: m.summary })),
    toggledServers,
    note: workspaceMcpConfigs.length === 0 ? "No workspace MCP config files (.mcp.json, .cursor/mcp.json, .agents/mcp_config.json) found. Recorded activeProfile in .agents/ctxlatch.json; global Antigravity plugins remain untouched for safety." : void 0
  };
}
function buildDescriptionFromBody(filePath, body) {
  const firstHeading = body.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith("# "));
  const cleanHeading = firstHeading ? firstHeading.replace(/^#+\s*/, "").replace(/["\r\n]/g, "").slice(0, 90) : path6.basename(filePath, path6.extname(filePath));
  return `Apply when working on ${cleanHeading}.`;
}
function slimWorkspaceRule(params) {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);
  const absTarget = path6.resolve(workspaceRoot, params.targetFile);
  if (!isInsideWorkspace(workspaceRoot, absTarget)) {
    return {
      ok: false,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0,
      error: "Refusing to modify files outside the active workspace root."
    };
  }
  if (!fs6.existsSync(absTarget) || !fs6.statSync(absTarget).isFile()) {
    return {
      ok: false,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0,
      error: `Target rule file not found: ${params.targetFile}`
    };
  }
  const raw = fs6.readFileSync(absTarget, "utf8");
  const fm = parseFrontmatter(raw);
  const isCursorMdc = absTarget.toLowerCase().endsWith(".mdc");
  const desc = typeof fm.data.description === "string" && fm.data.description.trim() ? fm.data.description.trim() : buildDescriptionFromBody(absTarget, fm.body);
  let nextFrontmatter;
  if (isCursorMdc) {
    const lines = ["---", `description: ${JSON.stringify(desc)}`];
    if (params.globs?.trim()) {
      lines.push(`globs: ${JSON.stringify(params.globs.trim())}`);
    }
    lines.push("alwaysApply: false", "---");
    nextFrontmatter = lines.join("\n");
  } else {
    const lines = ["---"];
    if (params.globs?.trim()) {
      lines.push("trigger: glob", `globs: ${JSON.stringify(params.globs.trim())}`);
    } else {
      lines.push("trigger: model_decision");
    }
    lines.push(`description: ${JSON.stringify(desc)}`, "---");
    nextFrontmatter = lines.join("\n");
  }
  const nextContent = `${nextFrontmatter}

${fm.body.replace(/^\s+/, "")}`;
  const relPath = toRelativeSafe(workspaceRoot, absTarget);
  const savedTokens = Math.max(0, Math.ceil(raw.length / 3.8) - 45);
  const mutation = {
    filePath: absTarget,
    relPath,
    action: "update",
    summary: params.globs?.trim() ? `Convert always-on rule to glob-scoped (${params.globs.trim()})` : "Convert always-on rule to progressive on-demand loading",
    nextContent
  };
  let backupId;
  if (params.apply) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: "slim:rule",
      summary: `Slim rule ${relPath} to progressive loading`,
      mutations: [mutation]
    });
  }
  return {
    ok: true,
    applied: Boolean(params.apply),
    backupId,
    changes: [
      {
        relPath,
        action: "update",
        summary: mutation.summary,
        estimatedSavedTokens: savedTokens
      }
    ],
    totalEstimatedSavedTokens: savedTokens
  };
}
function slimWorkspaceCandidates(params) {
  const env = params.env ?? process.env;
  const workspaceRoot = realpathSafe(params.workspaceRoot);
  const homeDir = params.homeDir ?? resolveHomeDir(env);
  const dataDir = params.dataDir ?? resolveDataDir(env, homeDir);
  const report = runXRay({ workspaceRoot, homeDir, dataDir, workspaceOnly: true, env });
  const candidates = report.findings.filter(
    (f) => f.ruleId === "C102" && f.canAutoSlim && isInsideWorkspace(workspaceRoot, f.file)
  );
  if (candidates.length === 0) {
    return {
      ok: true,
      applied: false,
      changes: [],
      totalEstimatedSavedTokens: 0
    };
  }
  const mutations = [];
  const changes = [];
  let totalSaved = 0;
  for (const c of candidates) {
    const raw = fs6.readFileSync(c.file, "utf8");
    const fm = parseFrontmatter(raw);
    const isCursorMdc = c.file.toLowerCase().endsWith(".mdc");
    const desc = typeof fm.data.description === "string" && fm.data.description.trim() ? fm.data.description.trim() : buildDescriptionFromBody(c.file, fm.body);
    const header = isCursorMdc ? `---
description: ${JSON.stringify(desc)}
alwaysApply: false
---` : `---
trigger: model_decision
description: ${JSON.stringify(desc)}
---`;
    const nextContent = `${header}

${fm.body.replace(/^\s+/, "")}`;
    const saved = c.reclaimableTokens ?? 0;
    totalSaved += saved;
    mutations.push({
      filePath: c.file,
      relPath: c.relFile,
      action: "update",
      summary: "Convert always-on rule to progressive on-demand loading",
      nextContent
    });
    changes.push({
      relPath: c.relFile,
      action: "update",
      summary: "Convert always-on rule to progressive on-demand loading",
      estimatedSavedTokens: saved
    });
  }
  let backupId;
  if (params.apply && mutations.length > 0) {
    backupId = applyPlannedMutations({
      workspaceRoot,
      dataDir,
      action: "slim:all",
      summary: `Slim ${mutations.length} workspace always-on rule(s) to progressive loading`,
      mutations
    });
  }
  return {
    ok: true,
    applied: Boolean(params.apply && mutations.length > 0),
    backupId,
    changes,
    totalEstimatedSavedTokens: totalSaved
  };
}

// src/profiler/probe.ts
import { spawn } from "node:child_process";
function probeSingleStdioServer(server, timeoutMs) {
  return new Promise((resolve) => {
    if (!server.command) {
      resolve({ tools: [], error: "No stdio command configured." });
      return;
    }
    let settled = false;
    const finish = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
      }
      resolve(res);
    };
    let child;
    try {
      child = spawn(server.command, server.args ?? [], {
        stdio: ["pipe", "pipe", "ignore"],
        shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(server.command),
        windowsHide: true
      });
    } catch (err) {
      resolve({ tools: [], error: err instanceof Error ? err.message : String(err) });
      return;
    }
    const timer = setTimeout(() => {
      finish({ tools: [], error: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);
    let buffer = Buffer.alloc(0);
    let sentToolsList = false;
    const sendJson = (payload) => {
      try {
        child.stdin?.write(`${JSON.stringify(payload)}
`);
      } catch {
      }
    };
    const handleMessage = (msg) => {
      if (msg.id === 1 && !sentToolsList) {
        sentToolsList = true;
        sendJson({ jsonrpc: "2.0", method: "notifications/initialized" });
        sendJson({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        return;
      }
      if (msg.id === 2) {
        const result = msg.result;
        const rawTools = Array.isArray(result?.tools) ? result.tools : [];
        const tools = rawTools.map((t) => {
          const obj = t && typeof t === "object" ? t : {};
          const name = typeof obj.name === "string" ? obj.name : "unnamed";
          return { name, tokens: estimateTokens(JSON.stringify(obj)) };
        });
        finish({ tools });
      }
    };
    const parseBuffer = () => {
      while (buffer.length > 0) {
        const text = buffer.toString("utf8");
        if (text.startsWith("Content-Length:")) {
          const sep = buffer.indexOf("\r\n\r\n");
          if (sep === -1) return;
          const header = buffer.subarray(0, sep).toString("utf8");
          const m = /Content-Length:\s*(\d+)/i.exec(header);
          if (!m) {
            buffer = buffer.subarray(sep + 4);
            continue;
          }
          const len = Number.parseInt(m[1], 10);
          const total = sep + 4 + len;
          if (buffer.length < total) return;
          const body = buffer.subarray(sep + 4, total).toString("utf8");
          buffer = buffer.subarray(total);
          try {
            handleMessage(JSON.parse(body));
          } catch {
          }
        } else {
          const nl = buffer.indexOf(10);
          if (nl === -1) return;
          const line = buffer.subarray(0, nl).toString("utf8").trim();
          buffer = buffer.subarray(nl + 1);
          if (!line.startsWith("{")) continue;
          try {
            handleMessage(JSON.parse(line));
          } catch {
          }
        }
      }
    };
    child.stdout?.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      parseBuffer();
    });
    child.on("error", (err) => {
      finish({ tools: [], error: err.message });
    });
    child.on("exit", (code) => {
      if (!settled) {
        finish({ tools: [], error: `Server exited early (code ${code ?? "null"})` });
      }
    });
    sendJson({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "ctxlatch-probe", version: "0.1.0" }
      }
    });
  });
}
async function probeStdioServers(servers, dataDir, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5e3;
  const cache = readProbedSchemaCache(dataDir);
  const targets = servers.filter((s) => {
    if (!s.probeEligible) return false;
    if (options.onlyServer && s.serverKey !== options.onlyServer && s.name !== options.onlyServer) {
      return false;
    }
    return true;
  });
  const outcomes = [];
  for (const srv of targets) {
    const start = Date.now();
    const res = await probeSingleStdioServer(srv, timeoutMs);
    const durationMs = Date.now() - start;
    if (res.error) {
      outcomes.push({
        serverKey: srv.serverKey,
        host: srv.host,
        ok: false,
        toolCount: 0,
        totalTokens: 0,
        durationMs,
        error: res.error
      });
      continue;
    }
    const totalTokens = res.tools.reduce((sum, t) => sum + t.tokens, 0);
    const fullKey = srv.pluginName ? `${srv.pluginName}_${srv.serverKey}` : srv.serverKey;
    const cacheKey = `${fullKey}:${srv.command ?? ""}:${(srv.args ?? []).join(" ")}`;
    cache[cacheKey] = {
      serverKey: srv.serverKey,
      probedAt: (/* @__PURE__ */ new Date()).toISOString(),
      tools: res.tools,
      instructionsTokens: 0
    };
    outcomes.push({
      serverKey: srv.serverKey,
      host: srv.host,
      ok: true,
      toolCount: res.tools.length,
      totalTokens,
      durationMs
    });
  }
  writeProbedSchemaCache(dataDir, cache);
  return outcomes;
}

// src/cli/install-plugin.ts
import fs7 from "node:fs";
import path7 from "node:path";
import { fileURLToPath as fileURLToPath2 } from "node:url";
var PLUGIN_COPY_ITEMS = [
  "plugin.json",
  "hooks.json",
  "mcp_config.json",
  "server.json",
  "package.json",
  "LICENSE",
  "dist",
  "rules",
  "scripts",
  "assets"
];
function resolvePackageRoot() {
  const here = path7.dirname(fileURLToPath2(import.meta.url));
  const cand1 = path7.resolve(here, "..");
  if (fs7.existsSync(path7.join(cand1, "plugin.json"))) return cand1;
  return path7.resolve(here, "..", "..");
}
function copyRecursive(src, dest) {
  const stat = fs7.statSync(src);
  if (stat.isDirectory()) {
    fs7.mkdirSync(dest, { recursive: true });
    for (const entry of fs7.readdirSync(src)) {
      copyRecursive(path7.join(src, entry), path7.join(dest, entry));
    }
  } else {
    fs7.mkdirSync(path7.dirname(dest), { recursive: true });
    fs7.copyFileSync(src, dest);
  }
}
function isCtxLatchHookCommand(cmd) {
  return typeof cmd === "string" && /ctxlatch/i.test(cmd);
}
function installAntigravity(homeDir) {
  const pkgRoot = resolvePackageRoot();
  const destDir = path7.join(homeDir, ".gemini", "config", "plugins", "ctxlatch");
  fs7.mkdirSync(destDir, { recursive: true });
  for (const item of PLUGIN_COPY_ITEMS) {
    const src = path7.join(pkgRoot, item);
    if (!fs7.existsSync(src)) continue;
    copyRecursive(src, path7.join(destDir, item));
  }
  return {
    host: "antigravity",
    action: "installed",
    targetPath: destDir,
    message: `Installed CtxLatch plugin files to ${destDir} without modifying ~/.gemini/config/config.json. Enable or manage via Antigravity UI: [CtxLatch](customization://ctxlatch)`
  };
}
function uninstallAntigravity(homeDir) {
  const destDir = path7.join(homeDir, ".gemini", "config", "plugins", "ctxlatch");
  if (!fs7.existsSync(destDir)) {
    return {
      host: "antigravity",
      action: "skipped",
      targetPath: destDir,
      message: "CtxLatch is not installed in ~/.gemini/config/plugins/ctxlatch."
    };
  }
  fs7.rmSync(destDir, { recursive: true, force: true });
  return {
    host: "antigravity",
    action: "uninstalled",
    targetPath: destDir,
    message: `Removed ${destDir} without touching ~/.gemini/config/config.json.`
  };
}
function resolveHookScriptPath(homeDir) {
  const installedHook = path7.join(homeDir, ".gemini", "config", "plugins", "ctxlatch", "scripts", "hook.mjs");
  if (fs7.existsSync(installedHook)) return installedHook;
  return path7.join(resolvePackageRoot(), "scripts", "hook.mjs");
}
function installClaudeCode(homeDir, env) {
  const claudeDir = env.CLAUDE_CONFIG_DIR?.trim() ? path7.resolve(env.CLAUDE_CONFIG_DIR.trim()) : path7.join(homeDir, ".claude");
  const settingsPath = path7.join(claudeDir, "settings.json");
  fs7.mkdirSync(claudeDir, { recursive: true });
  const settings = fs7.existsSync(settingsPath) ? parseJsoncSafe(fs7.readFileSync(settingsPath, "utf8")) ?? {} : {};
  const hooksObj = settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks) ? { ...settings.hooks } : {};
  const existingList = Array.isArray(hooksObj.SessionStart) ? [...hooksObj.SessionStart] : [];
  const filtered = existingList.filter((entry) => {
    if (!entry || typeof entry !== "object") return true;
    const obj = entry;
    if (isCtxLatchHookCommand(obj.command)) return false;
    if (Array.isArray(obj.hooks) && obj.hooks.some((h) => h && isCtxLatchHookCommand(h.command))) {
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
        timeout: 5
      }
    ]
  });
  hooksObj.SessionStart = filtered;
  settings.hooks = hooksObj;
  fs7.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
  return {
    host: "claude-code",
    action: "installed",
    targetPath: settingsPath,
    message: `Registered CtxLatch SessionStart hook in ${settingsPath} (all existing hooks preserved).`
  };
}
function uninstallClaudeCode(homeDir, env) {
  const claudeDir = env.CLAUDE_CONFIG_DIR?.trim() ? path7.resolve(env.CLAUDE_CONFIG_DIR.trim()) : path7.join(homeDir, ".claude");
  const settingsPath = path7.join(claudeDir, "settings.json");
  if (!fs7.existsSync(settingsPath)) {
    return {
      host: "claude-code",
      action: "skipped",
      targetPath: settingsPath,
      message: "Claude Code settings.json not found."
    };
  }
  const settings = parseJsoncSafe(fs7.readFileSync(settingsPath, "utf8")) ?? {};
  const hooksObj = settings.hooks && typeof settings.hooks === "object" && !Array.isArray(settings.hooks) ? { ...settings.hooks } : void 0;
  if (hooksObj && Array.isArray(hooksObj.SessionStart)) {
    hooksObj.SessionStart = hooksObj.SessionStart.filter((entry) => {
      if (!entry || typeof entry !== "object") return true;
      const obj = entry;
      if (isCtxLatchHookCommand(obj.command)) return false;
      if (Array.isArray(obj.hooks) && obj.hooks.some((h) => h && isCtxLatchHookCommand(h.command))) {
        return false;
      }
      return true;
    });
    settings.hooks = hooksObj;
    fs7.writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
  }
  return {
    host: "claude-code",
    action: "uninstalled",
    targetPath: settingsPath,
    message: `Removed CtxLatch hook entries from ${settingsPath} (other hooks preserved).`
  };
}
function installCursor(homeDir) {
  const cursorDir = path7.join(homeDir, ".cursor");
  const hooksPath = path7.join(cursorDir, "hooks.json");
  fs7.mkdirSync(cursorDir, { recursive: true });
  const cfg = fs7.existsSync(hooksPath) ? parseJsoncSafe(fs7.readFileSync(hooksPath, "utf8")) ?? { version: 1, hooks: {} } : { version: 1, hooks: {} };
  if (typeof cfg.version !== "number") cfg.version = 1;
  const hooksObj = cfg.hooks && typeof cfg.hooks === "object" && !Array.isArray(cfg.hooks) ? { ...cfg.hooks } : {};
  const existing = Array.isArray(hooksObj.sessionStart) ? [...hooksObj.sessionStart] : [];
  const filtered = existing.filter(
    (e) => !(e && typeof e === "object" && isCtxLatchHookCommand(e.command))
  );
  const hookPath = resolveHookScriptPath(homeDir).replace(/\\/g, "/");
  filtered.push({ command: `node "${hookPath}" cursor-session-start` });
  hooksObj.sessionStart = filtered;
  cfg.hooks = hooksObj;
  fs7.writeFileSync(hooksPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  return {
    host: "cursor",
    action: "installed",
    targetPath: hooksPath,
    message: `Registered CtxLatch sessionStart hook in ${hooksPath} (existing hooks preserved).`
  };
}
function uninstallCursor(homeDir) {
  const hooksPath = path7.join(homeDir, ".cursor", "hooks.json");
  if (!fs7.existsSync(hooksPath)) {
    return {
      host: "cursor",
      action: "skipped",
      targetPath: hooksPath,
      message: "Cursor hooks.json not found."
    };
  }
  const cfg = parseJsoncSafe(fs7.readFileSync(hooksPath, "utf8")) ?? {};
  const hooksObj = cfg.hooks && typeof cfg.hooks === "object" && !Array.isArray(cfg.hooks) ? { ...cfg.hooks } : void 0;
  if (hooksObj && Array.isArray(hooksObj.sessionStart)) {
    hooksObj.sessionStart = hooksObj.sessionStart.filter(
      (e) => !(e && typeof e === "object" && isCtxLatchHookCommand(e.command))
    );
    cfg.hooks = hooksObj;
    fs7.writeFileSync(hooksPath, JSON.stringify(cfg, null, 2) + "\n", "utf8");
  }
  return {
    host: "cursor",
    action: "uninstalled",
    targetPath: hooksPath,
    message: `Removed CtxLatch entries from ${hooksPath} (other hooks preserved).`
  };
}
function runInstall(host = "antigravity", env = process.env) {
  const homeDir = resolveHomeDir(env);
  const results = [];
  if (host === "antigravity" || host === "all") results.push(installAntigravity(homeDir));
  if (host === "claude-code" || host === "all") results.push(installClaudeCode(homeDir, env));
  if (host === "cursor" || host === "all") results.push(installCursor(homeDir));
  return results;
}
function runUninstall(host = "antigravity", env = process.env) {
  const homeDir = resolveHomeDir(env);
  const results = [];
  if (host === "antigravity" || host === "all") results.push(uninstallAntigravity(homeDir));
  if (host === "claude-code" || host === "all") results.push(uninstallClaudeCode(homeDir, env));
  if (host === "cursor" || host === "all") results.push(uninstallCursor(homeDir));
  return results;
}

// src/cli/main.ts
function parseArgs(argv) {
  const positional = [];
  const flags = /* @__PURE__ */ new Map();
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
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
function getStringFlag(flags, key) {
  const v = flags.get(key);
  return typeof v === "string" ? v : void 0;
}
function getBoolFlag(flags, key) {
  const v = flags.get(key);
  return v === true || v === "true" || v === "1";
}
function printHelp() {
  console.log(`CtxLatch v${CTXLATCH_VERSION} \u2014 Turn-0 Context Budget X-Ray, Rule-Rot Linter & Workspace Profile Switchboard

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
function parseHostTarget(raw) {
  const norm = (raw ?? "antigravity").trim().toLowerCase();
  if (norm === "claude-code" || norm === "claude") return "claude-code";
  if (norm === "cursor") return "cursor";
  if (norm === "all") return "all";
  return "antigravity";
}
async function main() {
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
  const workspaceRoot = path8.resolve(getStringFlag(flags, "workspace") ?? process.cwd());
  const homeDir = resolveHomeDir(process.env);
  const dataDir = resolveDataDir(process.env, homeDir);
  if (cmd === "xray" || cmd === "doctor" || cmd === "audit" || cmd === "check") {
    const workspaceOnly = getBoolFlag(flags, "workspace-only");
    const maxTokStr = getStringFlag(flags, "max-tokens");
    const maxStartupTokens = maxTokStr ? Number.parseInt(maxTokStr, 10) : void 0;
    const report = runXRay({
      workspaceRoot,
      homeDir,
      dataDir,
      workspaceOnly,
      maxStartupTokens: Number.isFinite(maxStartupTokens) ? maxStartupTokens : void 0
    });
    const outSarif = getStringFlag(flags, "out-sarif");
    if (outSarif) {
      fs8.mkdirSync(path8.dirname(path8.resolve(outSarif)), { recursive: true });
      fs8.writeFileSync(path8.resolve(outSarif), formatXRaySarif(report), "utf8");
    }
    const outMd = getStringFlag(flags, "out-md");
    if (outMd) {
      fs8.mkdirSync(path8.dirname(path8.resolve(outMd)), { recursive: true });
      fs8.writeFileSync(path8.resolve(outMd), formatXRayMarkdown(report), "utf8");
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
    const timeoutMs = timeoutStr ? Number.parseInt(timeoutStr, 10) : 5e3;
    const disc = discoverAll({ workspaceRoot, homeDir, dataDir, workspaceOnly });
    const outcomes = await probeStdioServers(disc.mcpServers, dataDir, {
      timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 5e3,
      onlyServer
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
          `[OK]   ${o.serverKey} (${o.host}): ${o.toolCount} tools, ${o.totalTokens.toLocaleString()} tokens (${o.durationMs}ms) \u2014 cached`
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
        console.log(`  [${c.action}] ${c.relPath} \u2014 ${c.summary}`);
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
    const res = targetFile ? slimWorkspaceRule({ workspaceRoot, targetFile, globs, apply, dataDir, homeDir }) : slimWorkspaceCandidates({ workspaceRoot, apply, dataDir, homeDir });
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
      res.applied ? `Slimmed ${res.changes.length} rule(s) (~${res.totalEstimatedSavedTokens.toLocaleString()} tokens/turn saved; backup: ${res.backupId}):` : `Dry-run slim preview (~${res.totalEstimatedSavedTokens.toLocaleString()} tokens/turn reclaimable; pass --apply to write):`
    );
    for (const c of res.changes) {
      console.log(`  [${c.action}] ${c.relPath} \u2014 ${c.summary} (-${c.estimatedSavedTokens.toLocaleString()} tok)`);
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
      dryRun ? `Dry-run undo preview for ${res.backupId} (${res.summary}):` : `Restored backup ${res.backupId} (${res.summary}):`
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
