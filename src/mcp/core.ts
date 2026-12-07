// Zero-subprocess, zero-network MCP Server + MCP Apps (SEP-1865) host for CtxLatch.
import fs from "node:fs";
import path from "node:path";
import type { Readable, Writable } from "node:stream";
import { CTXLATCH_VERSION, resolveDataDir, resolveHomeDir } from "../config.js";
import { runXRay } from "../doctor/index.js";
import { formatXRayMarkdown, formatXRaySarif, formatXRayTable } from "../doctor/report.js";
import { listBackups, undoBackup } from "../profile/backup.js";
import { slimWorkspaceRule, switchWorkspaceProfile } from "../profile/manager.js";
import { PANEL_HTML } from "../ui/panel.generated.js";

export const PANEL_RESOURCE_URI = "ui://ctxlatch/panel.html";
export const PANEL_MIME_TYPE = "text/html;profile=mcp-app";

export interface McpToolDef {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpRuntimeContext {
  cwd?: string;
  homeDir?: string;
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const MAX_MCP_BODY_BYTES = 16 * 1024 * 1024;

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: "ctxlatch_xray",
    title: "Turn-0 Context X-Ray",
    description:
      "Read-only Turn-0 token breakdown, instruction-rot linter (C001-C004), and reclaimable context savings across Antigravity, Claude Code, Cursor, and Codex.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Optional workspace root directory." },
        workspaceOnly: { type: "boolean", description: "Scan only workspace files (default false)." },
        format: {
          type: "string",
          enum: ["table", "json", "md", "sarif"],
          description: "Output text format (default: table).",
        },
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_RESOURCE_URI },
    },
  },
  {
    name: "ctxlatch_open",
    title: "CtxLatch Switchboard",
    description:
      "Open the interactive CtxLatch Turn-0 Context Budget & Workspace Profile Switchboard panel.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Optional workspace root directory." },
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_RESOURCE_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "CtxLatch" },
          { type: "global", title: "CtxLatch" },
        ],
      },
    },
  },
  // App-only tools (visibility: ["app"]) — hidden from LLM models, invocable only by human UI actions.
  {
    name: "ctxlatch_app_refresh",
    title: "Refresh Switchboard",
    description: "App-only refresh of live Turn-0 context X-Ray data.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
      },
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "ctxlatch_app_switch_profile",
    title: "Switch Workspace Profile",
    description: "App-only workspace profile switcher with automatic SHA-256 backup.",
    inputSchema: {
      type: "object",
      properties: {
        profile: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["profile"],
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "ctxlatch_app_slim_rule",
    title: "Slim Workspace Rule",
    description: "App-only converter turning an always-on workspace rule into progressive loading with SHA-256 backup.",
    inputSchema: {
      type: "object",
      properties: {
        file: { type: "string" },
        globs: { type: "string" },
        cwd: { type: "string" },
      },
      required: ["file"],
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
  {
    name: "ctxlatch_app_undo",
    title: "Undo Last Workspace Change",
    description: "App-only SHA-256 verified rollback of the latest CtxLatch workspace mutation.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string" },
      },
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
];

export function resolvePanelHtml(env: NodeJS.ProcessEnv = process.env): string {
  const overridePath = env.CTXLATCH_APP_HTML?.trim();
  if (overridePath && fs.existsSync(overridePath)) {
    try {
      return fs.readFileSync(overridePath, "utf8");
    } catch {
      // Fallback to bundled HTML
    }
  }
  return PANEL_HTML;
}

export function handleToolCall(
  name: string,
  args: Record<string, unknown>,
  runtime: McpRuntimeContext = {},
): { text: string; structuredContent?: Record<string, unknown>; isError?: boolean } {
  const env = runtime.env ?? process.env;
  const homeDir = runtime.homeDir ?? resolveHomeDir(env);
  const dataDir = runtime.dataDir ?? resolveDataDir(env, homeDir);
  const cwd = path.resolve(
    typeof args.cwd === "string" && args.cwd.trim() ? args.cwd : runtime.cwd ?? process.cwd(),
  );

  const buildPayload = (workspaceOnly = false, lastMessage?: string) => {
    const report = runXRay({ workspaceRoot: cwd, homeDir, dataDir, workspaceOnly, env });
    const backupsCount = listBackups(dataDir, cwd).length;
    return { report, backupsCount, lastMessage };
  };

  if (name === "ctxlatch_xray") {
    const workspaceOnly = args.workspaceOnly === true;
    const payload = buildPayload(workspaceOnly);
    const fmt = args.format === "json" || args.format === "md" || args.format === "sarif" ? args.format : "table";
    const text =
      fmt === "json"
        ? JSON.stringify(payload.report, null, 2)
        : fmt === "md"
          ? formatXRayMarkdown(payload.report)
          : fmt === "sarif"
            ? formatXRaySarif(payload.report)
            : formatXRayTable(payload.report);
    return { text, structuredContent: payload as unknown as Record<string, unknown> };
  }

  if (name === "ctxlatch_open" || name === "ctxlatch_app_refresh") {
    const payload = buildPayload(false);
    const r = payload.report;
    const text =
      `CtxLatch Switchboard ready: ${r.totals.turn0Tokens.toLocaleString()} Turn-0 tokens ` +
      `(reclaimable: -${r.totals.reclaimableTokens.toLocaleString()} / -${r.totals.reclaimablePercent}%), ` +
      `Health ${r.health.score}/100 (${r.health.grade}).`;
    return { text, structuredContent: payload as unknown as Record<string, unknown> };
  }

  if (name === "ctxlatch_app_switch_profile") {
    const profile = typeof args.profile === "string" ? args.profile.trim() : "";
    if (!profile) return { text: "Missing required argument: profile", isError: true };
    const res = switchWorkspaceProfile({ workspaceRoot: cwd, profileName: profile, apply: true, dataDir, homeDir, env });
    if (!res.ok) return { text: res.error ?? "Profile switch failed.", isError: true };
    const msg = res.applied
      ? `Switched workspace profile to "${profile}" (backup ${res.backupId}).`
      : `Profile "${profile}" is already active.`;
    const payload = buildPayload(false, msg);
    return { text: msg, structuredContent: payload as unknown as Record<string, unknown> };
  }

  if (name === "ctxlatch_app_slim_rule") {
    const file = typeof args.file === "string" ? args.file.trim() : "";
    if (!file) return { text: "Missing required argument: file", isError: true };
    const globs = typeof args.globs === "string" ? args.globs : undefined;
    const res = slimWorkspaceRule({ workspaceRoot: cwd, targetFile: file, globs, apply: true, dataDir, homeDir, env });
    if (!res.ok) return { text: res.error ?? "Rule slim failed.", isError: true };
    const msg = `Converted ${file} to progressive loading (~${res.totalEstimatedSavedTokens.toLocaleString()} tokens/turn saved, backup ${res.backupId}).`;
    const payload = buildPayload(false, msg);
    return { text: msg, structuredContent: payload as unknown as Record<string, unknown> };
  }

  if (name === "ctxlatch_app_undo") {
    const res = undoBackup({ dataDir, workspaceRoot: cwd, dryRun: false });
    if (!res.ok) return { text: res.error ?? "Undo failed.", isError: true };
    const msg = `Reverted backup ${res.backupId} (${res.restoredFiles.length} restored, ${res.removedNewFiles.length} removed).`;
    const payload = buildPayload(false, msg);
    return { text: msg, structuredContent: payload as unknown as Record<string, unknown> };
  }

  return { text: `Unknown tool: ${name}`, isError: true };
}

export function handleJsonRpcMessage(
  req: JsonRpcRequest,
  runtime: McpRuntimeContext = {},
): Record<string, unknown> | null {
  const method = req.method;
  const id = req.id;

  if (!method) {
    if (id === undefined) return null;
    return { jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid Request" } };
  }

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id: id ?? null, result: {} };
  }

  if (method === "initialize") {
    const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : DEFAULT_PROTOCOL_VERSION;
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: {
          name: "ctxlatch",
          version: CTXLATCH_VERSION,
        },
      },
    };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === "resources/list") {
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        resources: [
          {
            uri: PANEL_RESOURCE_URI,
            name: "CtxLatch Switchboard",
            description: "Interactive Turn-0 context budget profiler, rule-rot inspector, and workspace profile switcher.",
            mimeType: PANEL_MIME_TYPE,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      },
    };
  }

  if (method === "resources/read") {
    const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
    if (uri !== PANEL_RESOURCE_URI) {
      return {
        jsonrpc: "2.0",
        id: id ?? null,
        error: { code: -32002, message: `Resource not found: ${uri}` },
      };
    }
    const html = resolvePanelHtml(runtime.env);
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        contents: [
          {
            uri: PANEL_RESOURCE_URI,
            mimeType: PANEL_MIME_TYPE,
            text: html,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      },
    };
  }

  if (method === "tools/call") {
    const toolName = typeof req.params?.name === "string" ? req.params.name : "";
    const toolArgs =
      req.params?.arguments && typeof req.params.arguments === "object" && !Array.isArray(req.params.arguments)
        ? (req.params.arguments as Record<string, unknown>)
        : {};
    const outcome = handleToolCall(toolName, toolArgs, runtime);
    return {
      jsonrpc: "2.0",
      id: id ?? null,
      result: {
        content: [{ type: "text", text: outcome.text }],
        ...(outcome.structuredContent ? { structuredContent: outcome.structuredContent } : {}),
        ...(outcome.isError ? { isError: true } : {}),
      },
    };
  }

  return {
    jsonrpc: "2.0",
    id: id ?? null,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export function startMcpStdioLoop(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
  runtime: McpRuntimeContext = {},
): void {
  let buffer = Buffer.alloc(0);
  let useContentLengthFraming = false;

  const writeResponse = (resp: Record<string, unknown>) => {
    const json = JSON.stringify(resp);
    if (useContentLengthFraming) {
      const len = Buffer.byteLength(json, "utf8");
      output.write(`Content-Length: ${len}\r\n\r\n${json}`);
    } else {
      output.write(`${json}\n`);
    }
  };

  const dispatchBody = (body: string) => {
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(body) as JsonRpcRequest;
    } catch {
      writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const resp = handleJsonRpcMessage(req, runtime);
    if (resp) writeResponse(resp);
  };

  const drain = () => {
    while (buffer.length > 0) {
      if (buffer.length > MAX_MCP_BODY_BYTES) {
        buffer = Buffer.alloc(0);
        writeResponse({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Message too large" } });
        return;
      }

      const preview = buffer.subarray(0, Math.min(32, buffer.length)).toString("utf8");
      if (/^Content-Length:/i.test(preview)) {
        useContentLengthFraming = true;
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd === -1) return;
        const headerStr = buffer.subarray(0, headerEnd).toString("utf8");
        const m = /Content-Length:\s*(\d+)/i.exec(headerStr);
        if (!m) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const contentLen = Number.parseInt(m[1]!, 10);
        const frameEnd = headerEnd + 4 + contentLen;
        if (buffer.length < frameEnd) return;
        const body = buffer.subarray(headerEnd + 4, frameEnd).toString("utf8");
        buffer = buffer.subarray(frameEnd);
        dispatchBody(body);
      } else {
        const nl = buffer.indexOf(10);
        if (nl === -1) return;
        const line = buffer.subarray(0, nl).toString("utf8").trim();
        buffer = buffer.subarray(nl + 1);
        if (!line) continue;
        dispatchBody(line);
      }
    }
  };

  input.on("data", (chunk: Buffer | string) => {
    buffer = Buffer.concat([buffer, typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk]);
    drain();
  });
}
