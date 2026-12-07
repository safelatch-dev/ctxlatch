// CLI-ONLY module: opt-in sandboxed stdio MCP tools/list introspection.
// Never imported by dist/mcp-server.mjs or dist/hook.mjs so runtime bundles stay 100% zero-subprocess.
import { spawn, type ChildProcess } from "node:child_process";
import { estimateTokens } from "../discover/parse.js";
import type { DiscoveredMcpServer } from "../types.js";
import {
  readProbedSchemaCache,
  writeProbedSchemaCache,
  type CachedServerSchema,
} from "./catalog.js";

export interface ProbeOutcome {
  serverKey: string;
  host: string;
  ok: boolean;
  toolCount: number;
  totalTokens: number;
  durationMs: number;
  error?: string;
}

function probeSingleStdioServer(
  server: DiscoveredMcpServer,
  timeoutMs: number,
): Promise<{ tools: Array<{ name: string; tokens: number }>; error?: string }> {
  return new Promise((resolve) => {
    if (!server.command) {
      resolve({ tools: [], error: "No stdio command configured." });
      return;
    }

    let settled = false;
    const finish = (res: { tools: Array<{ name: string; tokens: number }>; error?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child?.kill();
      } catch {
        // Ignore already-exited child
      }
      resolve(res);
    };

    let child: ChildProcess | undefined;
    try {
      child = spawn(server.command, server.args ?? [], {
        stdio: ["pipe", "pipe", "ignore"],
        shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(server.command),
        windowsHide: true,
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

    const sendJson = (payload: Record<string, unknown>) => {
      try {
        child.stdin?.write(`${JSON.stringify(payload)}\n`);
      } catch {
        // Ignore broken pipe
      }
    };

    const handleMessage = (msg: Record<string, unknown>) => {
      if (msg.id === 1 && !sentToolsList) {
        sentToolsList = true;
        sendJson({ jsonrpc: "2.0", method: "notifications/initialized" });
        sendJson({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        return;
      }
      if (msg.id === 2) {
        const result = msg.result as Record<string, unknown> | undefined;
        const rawTools = Array.isArray(result?.tools) ? result!.tools : [];
        const tools = rawTools.map((t) => {
          const obj = t && typeof t === "object" ? (t as Record<string, unknown>) : {};
          const name = typeof obj.name === "string" ? obj.name : "unnamed";
          return { name, tokens: estimateTokens(JSON.stringify(obj)) };
        });
        finish({ tools });
      }
    };

    const parseBuffer = () => {
      while (buffer.length > 0) {
        const text = buffer.toString("utf8");
        // Support Content-Length framed JSON-RPC or newline-delimited JSON-RPC
        if (text.startsWith("Content-Length:")) {
          const sep = buffer.indexOf("\r\n\r\n");
          if (sep === -1) return;
          const header = buffer.subarray(0, sep).toString("utf8");
          const m = /Content-Length:\s*(\d+)/i.exec(header);
          if (!m) {
            buffer = buffer.subarray(sep + 4);
            continue;
          }
          const len = Number.parseInt(m[1]!, 10);
          const total = sep + 4 + len;
          if (buffer.length < total) return;
          const body = buffer.subarray(sep + 4, total).toString("utf8");
          buffer = buffer.subarray(total);
          try {
            handleMessage(JSON.parse(body) as Record<string, unknown>);
          } catch {
            // Skip malformed frame
          }
        } else {
          const nl = buffer.indexOf(10);
          if (nl === -1) return;
          const line = buffer.subarray(0, nl).toString("utf8").trim();
          buffer = buffer.subarray(nl + 1);
          if (!line.startsWith("{")) continue;
          try {
            handleMessage(JSON.parse(line) as Record<string, unknown>);
          } catch {
            // Skip non-JSON log lines
          }
        }
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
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
        clientInfo: { name: "ctxlatch-probe", version: "0.1.0" },
      },
    });
  });
}

export async function probeStdioServers(
  servers: DiscoveredMcpServer[],
  dataDir: string,
  options: { timeoutMs?: number; onlyServer?: string } = {},
): Promise<ProbeOutcome[]> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const cache: Record<string, CachedServerSchema> = readProbedSchemaCache(dataDir);
  const targets = servers.filter((s) => {
    if (!s.probeEligible) return false;
    if (options.onlyServer && s.serverKey !== options.onlyServer && s.name !== options.onlyServer) {
      return false;
    }
    return true;
  });

  const outcomes: ProbeOutcome[] = [];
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
        error: res.error,
      });
      continue;
    }

    const totalTokens = res.tools.reduce((sum, t) => sum + t.tokens, 0);
    const fullKey = srv.pluginName ? `${srv.pluginName}_${srv.serverKey}` : srv.serverKey;
    const cacheKey = `${fullKey}:${srv.command ?? ""}:${(srv.args ?? []).join(" ")}`;
    cache[cacheKey] = {
      serverKey: srv.serverKey,
      probedAt: new Date().toISOString(),
      tools: res.tools,
      instructionsTokens: 0,
    };

    outcomes.push({
      serverKey: srv.serverKey,
      host: srv.host,
      ok: true,
      toolCount: res.tools.length,
      totalTokens,
      durationMs,
    });
  }

  writeProbedSchemaCache(dataDir, cache);
  return outcomes;
}
