import type { FrontmatterParseResult } from "../types.js";

export function stripJsoncCommentsAndTrailingCommas(raw: string): string {
  const input = raw.replace(/^\uFEFF/, "");
  let withoutComments = "";
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!;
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
    const ch = withoutComments[i]!;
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
      while (j < withoutComments.length && /\s/.test(withoutComments[j]!)) j++;
      if (withoutComments[j] === "}" || withoutComments[j] === "]") continue;
    }
    cleaned += ch;
  }

  return cleaned;
}

export function parseJsoncSafe(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function parseJsoncWithError(raw: string): {
  value?: Record<string, unknown>;
  error?: string;
} {
  try {
    const parsed = JSON.parse(stripJsoncCommentsAndTrailingCommas(raw)) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { error: "Root JSON value must be an object." };
    }
    return { value: parsed as Record<string, unknown> };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function parseFrontmatter(raw: string): FrontmatterParseResult {
  const text = raw.replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    return {
      hasFrontmatter: false,
      data: {},
      body: text,
      bodyStartLine: 1,
      errors: [],
      globsIsArray: false,
    };
  }

  let endIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === "---") {
      endIdx = i;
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
      globsIsArray: false,
    };
  }

  const data: Record<string, string | boolean | string[]> = {};
  const errors: Array<{ message: string; line: number }> = [];
  let globsIsArray = false;

  let i = 1;
  while (i < endIdx) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      i++;
      continue;
    }

    const match = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(trimmed);
    if (!match) {
      // Allow indented metadata subkeys like `  icon: handyman`
      if (/^\s+/.test(line)) {
        i++;
        continue;
      }
      errors.push({ message: `Malformed frontmatter line: ${trimmed.slice(0, 60)}`, line: i + 1 });
      i++;
      continue;
    }

    const key = match[1]!;
    let value = match[2]!.trim();

    if (value === ">-" || value === ">" || value === "|-" || value === "|") {
      const blockLines: string[] = [];
      i++;
      while (i < endIdx && (/^\s+/.test(lines[i]!) || lines[i]!.trim() === "")) {
        blockLines.push(lines[i]!.trim());
        i++;
      }
      data[key] = blockLines.filter(Boolean).join(" ");
      continue;
    }

    if (value === "") {
      // Check if followed by YAML list items (`- foo`) or nested object
      const arr: string[] = [];
      let j = i + 1;
      while (j < endIdx) {
        const nextLine = lines[j]!;
        if (!nextLine.trim()) {
          j++;
          continue;
        }
        const itemMatch = /^\s+-\s+(.+)$/.exec(nextLine);
        if (itemMatch) {
          arr.push(stripQuotes(itemMatch[1]!.trim()));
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
      const parts = inner
        ? inner.split(",").map((s) => stripQuotes(s.trim())).filter(Boolean)
        : [];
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
    globsIsArray,
  };
}

function stripQuotes(s: string): string {
  if (
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2) ||
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2)
  ) {
    return s.slice(1, -1);
  }
  return s;
}

export interface ParsedTomlMcpServer {
  name: string;
  command?: string;
  args?: string[];
  url?: string;
  enabled: boolean;
}

export function parseCodexTomlMcpServers(raw: string): ParsedTomlMcpServer[] {
  const lines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  const servers = new Map<string, ParsedTomlMcpServer>();
  let currentName: string | null = null;

  for (const rawLine of lines) {
    const line = stripTomlInlineComment(rawLine).trim();
    if (!line) continue;

    const sectionMatch = /^\[(.+)\]$/.exec(line);
    if (sectionMatch) {
      const header = sectionMatch[1]!.trim();
      const mcpMatch = /^mcp_servers\.["']?([A-Za-z0-9_-]+)["']?$/.exec(header);
      if (mcpMatch) {
        currentName = mcpMatch[1]!;
        if (!servers.has(currentName)) {
          servers.set(currentName, { name: currentName, enabled: true });
        }
      } else {
        currentName = null;
      }
      continue;
    }

    if (!currentName) continue;
    const srv = servers.get(currentName)!;
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1]!;
    const val = kv[2]!.trim();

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
      srv.args = inner
        ? inner.split(",").map((part) => stripQuotes(part.trim())).filter(Boolean)
        : [];
    }
  }

  return Array.from(servers.values());
}

function stripTomlInlineComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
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

/**
 * Deterministic zero-dependency token estimator calibrated across ASCII prose (~4.0 chars/tok),
 * dense code/JSON punctuation (~3.4 chars/tok), and CJK ideographs (~1.6 chars/tok).
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let punctCount = 0;
  let asciiCount = 0;

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount++;
    } else if (
      code === 123 || code === 125 || code === 91 || code === 93 ||
      code === 58 || code === 44 || code === 34 || code === 60 || code === 62
    ) {
      punctCount++;
    } else {
      asciiCount++;
    }
  }

  const estimate = asciiCount / 4.0 + punctCount / 2.2 + cjkCount / 1.55;
  return Math.max(1, Math.ceil(estimate));
}
