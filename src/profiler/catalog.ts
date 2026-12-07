import fs from "node:fs";
import path from "node:path";
import { estimateTokens, parseJsoncSafe } from "../discover/parse.js";

export interface CatalogMcpBenchmark {
  key: string;
  patterns: RegExp[];
  toolCount: number;
  estimatedTokens: number;
}

export interface CachedServerSchema {
  serverKey: string;
  probedAt?: string;
  tools: Array<{ name: string; tokens: number }>;
  instructionsTokens: number;
}

/**
 * Offline benchmark catalog of common MCP servers (tool counts and approximate Turn-0 schema tokens).
 * Used only as fallback when neither host disk cache nor user-probed schema cache exists.
 */
export const MCP_BENCHMARK_CATALOG: CatalogMcpBenchmark[] = [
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
  { key: "ctxlatch", patterns: [/ctxlatch/i], toolCount: 2, estimatedTokens: 290 },
];

export function lookupMcpCatalog(
  serverKey: string,
  command?: string,
  args?: string[],
  url?: string,
): CatalogMcpBenchmark | undefined {
  const haystack = [serverKey, command ?? "", ...(args ?? []), url ?? ""].join(" ");
  for (const entry of MCP_BENCHMARK_CATALOG) {
    if (entry.patterns.some((re) => re.test(haystack))) {
      return entry;
    }
  }
  return undefined;
}

/**
 * Reads Antigravity's on-disk MCP tool schema cache (`<appDataDir>/mcp/<serverName>/*.json`)
 * completely offline with zero subprocess calls.
 */
export function readAntigravityMcpCache(
  appDataDir: string,
): Map<string, CachedServerSchema> {
  const result = new Map<string, CachedServerSchema>();
  const mcpRoot = path.join(appDataDir, "mcp");
  let serverDirs: fs.Dirent[];
  try {
    serverDirs = fs.readdirSync(mcpRoot, { withFileTypes: true });
  } catch {
    return result;
  }

  for (const dir of serverDirs) {
    if (!dir.isDirectory()) continue;
    const srvPath = path.join(mcpRoot, dir.name);
    const tools: Array<{ name: string; tokens: number }> = [];
    let instructionsTokens = 0;
    try {
      const files = fs.readdirSync(srvPath, { withFileTypes: true });
      for (const f of files) {
        if (!f.isFile()) continue;
        const full = path.join(srvPath, f.name);
        if (f.name.endsWith(".json")) {
          const raw = fs.readFileSync(full, "utf8");
          tools.push({
            name: f.name.replace(/\.json$/i, ""),
            tokens: estimateTokens(raw),
          });
        } else if (f.name.toLowerCase() === "instructions.md") {
          instructionsTokens = estimateTokens(fs.readFileSync(full, "utf8"));
        }
      }
    } catch {
      continue;
    }
    if (tools.length > 0 || instructionsTokens > 0) {
      result.set(dir.name, {
        serverKey: dir.name,
        tools,
        instructionsTokens,
      });
    }
  }

  return result;
}

export function getProbedCachePath(dataDir: string): string {
  return path.join(dataDir, "schema-cache.json");
}

export function readProbedSchemaCache(
  dataDir: string,
): Record<string, CachedServerSchema> {
  const file = getProbedCachePath(dataDir);
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = parseJsoncSafe(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed.servers !== "object" || !parsed.servers) return {};
    return parsed.servers as Record<string, CachedServerSchema>;
  } catch {
    return {};
  }
}

export function writeProbedSchemaCache(
  dataDir: string,
  servers: Record<string, CachedServerSchema>,
): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = getProbedCachePath(dataDir);
  fs.writeFileSync(
    file,
    JSON.stringify({ version: 1, updatedAt: new Date().toISOString(), servers }, null, 2) + "\n",
    "utf8",
  );
}
