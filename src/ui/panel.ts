import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod";
import type { XRayReport } from "../types.js";

interface PanelPayload {
  report: XRayReport;
  backupsCount?: number;
  lastMessage?: string;
}

const app = new App({ name: "CtxLatch", version: "0.1.0" }, {});
let currentPayload: PanelPayload | null = null;
let busy = false;

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function fmt(n: number): string {
  return Number(n || 0).toLocaleString("en-US");
}

function toFileUri(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/");
  const encoded = norm
    .split("/")
    .map((seg, idx) => (idx === 0 && /^[A-Za-z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join("/");
  if (/^[A-Za-z]:\//.test(norm)) return `file:///${encoded}`;
  if (norm.startsWith("/")) return `file://${encoded}`;
  return `file:///${encoded}`;
}

function showToast(msg: string) {
  const toast = el<HTMLDivElement>("toast");
  toast.textContent = msg;
  toast.hidden = !msg;
}

function setBusy(next: boolean) {
  busy = next;
  el<HTMLButtonElement>("btn-refresh").disabled = next;
  el<HTMLButtonElement>("btn-undo").disabled = next;
}

type RequestCapableApp = App & {
  request?: (
    req: { method: string; params?: Record<string, unknown> },
    schema: z.ZodTypeAny,
  ) => Promise<unknown>;
};

async function openFileInHost(filePath: string) {
  if (!filePath || filePath === ".") return;
  try {
    const reqApp = app as RequestCapableApp;
    if (typeof reqApp.request === "function") {
      await reqApp.request(
        {
          method: "com.google.antigravity/toggle-aux-pane",
          params: { tabType: "fileView", uri: toFileUri(filePath) },
        },
        z.object({ isError: z.boolean().optional() }).passthrough(),
      );
      return;
    }
    showToast(`File: ${filePath}`);
  } catch {
    showToast(`File: ${filePath}`);
  }
}

async function callAppTool(name: string, args: Record<string, unknown>) {
  if (busy) return;
  setBusy(true);
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const structured = (res as { structuredContent?: PanelPayload }).structuredContent;
    if (structured?.report) {
      currentPayload = structured;
      render(structured);
      if (structured.lastMessage) showToast(structured.lastMessage);
    } else {
      const txt = (res.content ?? [])
        .map((c) => ("text" in c ? c.text : ""))
        .join(" ")
        .trim();
      if (txt) showToast(txt);
    }
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  } finally {
    setBusy(false);
  }
}

function render(payload: PanelPayload) {
  const rep = payload.report;
  el<HTMLParagraphElement>("workspace-label").textContent = rep.workspaceRoot;

  el<HTMLElement>("kpi-turn0").textContent = `${fmt(rep.totals.turn0Tokens)} tok`;
  el<HTMLElement>("kpi-split").textContent =
    `MCP ${fmt(rep.totals.mcpTokens)} · Rules ${fmt(rep.totals.rulesTokens)} · Skills ${fmt(rep.totals.skillsTurn0Tokens)}`;

  el<HTMLElement>("kpi-reclaim").textContent =
    `-${fmt(rep.totals.reclaimableTokens)} (${rep.totals.reclaimablePercent}%)`;
  el<HTMLElement>("kpi-deferred").textContent =
    `${fmt(rep.totals.deferredTokens)} tok deferred`;

  const gradeEl = el<HTMLElement>("kpi-grade");
  gradeEl.textContent = `${rep.health.score}/100 (${rep.health.grade})`;
  gradeEl.className =
    "kpi-value " +
    (rep.health.score >= 90 ? "accent-ok" : rep.health.score >= 70 ? "accent-warn" : "accent-bad");
  el<HTMLElement>("kpi-issues").textContent =
    `${rep.health.highCount} high · ${rep.health.mediumCount} med · ${rep.health.dietTipsCount} diet`;

  const undoBtn = el<HTMLButtonElement>("btn-undo");
  undoBtn.hidden = !(payload.backupsCount && payload.backupsCount > 0);
  if (payload.backupsCount) {
    undoBtn.textContent = `Undo (${payload.backupsCount})`;
  }

  // Profiles
  const pillsRoot = el<HTMLDivElement>("profile-pills");
  pillsRoot.replaceChildren();
  for (const prof of rep.availableProfiles) {
    const btn = document.createElement("button");
    btn.className = `btn ${rep.activeProfile === prof ? "btn-active" : ""}`;
    btn.textContent = prof;
    btn.onclick = () =>
      void callAppTool("ctxlatch_app_switch_profile", {
        profile: prof,
        cwd: rep.workspaceRoot,
      });
    pillsRoot.appendChild(btn);
  }

  // Host chips
  const chipsRoot = el<HTMLDivElement>("host-chips");
  chipsRoot.replaceChildren();
  for (const h of rep.byHost) {
    const span = document.createElement("span");
    span.className = "badge";
    span.textContent = `${h.host}: ${fmt(h.turn0Tokens)}`;
    chipsRoot.appendChild(span);
  }

  // Leaderboard
  const lbRoot = el<HTMLDivElement>("leaderboard");
  lbRoot.replaceChildren();
  const top = rep.leaderboard.filter((i) => i.turn0Tokens > 0).slice(0, 12);
  if (top.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "No active Turn-0 context consumers detected in this workspace.";
    lbRoot.appendChild(empty);
  } else {
    const maxTok = Math.max(...top.map((t) => t.turn0Tokens), 1);
    for (const item of top) {
      const row = document.createElement("div");
      row.className = "row";

      const rowTop = document.createElement("div");
      rowTop.className = "row-top";

      const label = document.createElement("span");
      label.className = "row-label";
      label.textContent = item.label;
      label.title = `Open ${item.file}`;
      label.onclick = () => void openFileInHost(item.file);

      const meta = document.createElement("div");
      meta.className = "row-meta";
      const tokSpan = document.createElement("strong");
      tokSpan.textContent = `${fmt(item.turn0Tokens)} tok`;
      const tagSpan = document.createElement("span");
      tagSpan.className = "badge";
      tagSpan.textContent = `${item.host}/${item.scope}`;
      meta.append(tokSpan, tagSpan);

      if (item.canAutoSlim && item.kind === "rule") {
        const slimBtn = document.createElement("button");
        slimBtn.className = "btn btn-sm";
        slimBtn.textContent = "Slim";
        slimBtn.onclick = () =>
          void callAppTool("ctxlatch_app_slim_rule", {
            file: item.relFile,
            cwd: rep.workspaceRoot,
          });
        meta.appendChild(slimBtn);
      }

      rowTop.append(label, meta);

      const track = document.createElement("div");
      track.className = "bar-track";
      const fill = document.createElement("div");
      fill.className = `bar-fill ${item.turn0Tokens >= 4000 ? "heavy" : ""}`;
      fill.style.width = `${Math.max(3, Math.round((item.turn0Tokens / maxTok) * 100))}%`;
      track.appendChild(fill);

      row.append(rowTop, track);
      lbRoot.appendChild(row);
    }
  }

  // Findings
  const fRoot = el<HTMLDivElement>("findings");
  fRoot.replaceChildren();
  if (rep.findings.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = "0 instruction-rot findings. Your Turn-0 context is clean.";
    fRoot.appendChild(empty);
  } else {
    for (const f of rep.findings.slice(0, 14)) {
      const row = document.createElement("div");
      row.className = "row";

      const rowTop = document.createElement("div");
      rowTop.className = "row-top";

      const title = document.createElement("span");
      title.className = "row-label";
      title.textContent = `[${f.ruleId}] ${f.relFile}${f.line ? `:${f.line}` : ""}`;
      title.onclick = () => void openFileInHost(f.file);

      const sev = document.createElement("span");
      sev.className =
        "badge " +
        (f.track === "health"
          ? f.severity === "high"
            ? "accent-bad"
            : "accent-warn"
          : "accent-ok");
      sev.textContent = f.track === "health" ? f.severity.toUpperCase() : "DIET";
      rowTop.append(title, sev);

      const msg = document.createElement("div");
      msg.className = "row-meta";
      msg.textContent = f.message;

      row.append(rowTop, msg);
      fRoot.appendChild(row);
    }
  }
}

el<HTMLButtonElement>("btn-refresh").onclick = () => {
  void callAppTool("ctxlatch_app_refresh", {
    cwd: currentPayload?.report.workspaceRoot,
  });
};

el<HTMLButtonElement>("btn-undo").onclick = () => {
  void callAppTool("ctxlatch_app_undo", {
    cwd: currentPayload?.report.workspaceRoot,
  });
};

el<HTMLButtonElement>("btn-attach").onclick = async () => {
  if (!currentPayload?.report) return;
  const r = currentPayload.report;
  const text =
    `CtxLatch Turn-0 X-Ray (${r.workspaceRoot}): ${fmt(r.totals.turn0Tokens)} tokens ` +
    `(reclaimable: -${fmt(r.totals.reclaimableTokens)} / -${r.totals.reclaimablePercent}%), ` +
    `Health ${r.health.score}/100 (${r.health.grade}), ${r.health.highCount} high findings.`;
  await app.updateModelContext({ content: [{ type: "text", text }] });
  showToast("Attached Turn-0 context summary to your next message.");
};

el<HTMLButtonElement>("btn-ask-fix").onclick = async () => {
  if (!currentPayload?.report) return;
  const health = currentPayload.report.findings.filter((f) => f.track === "health").slice(0, 6);
  const summary =
    health.length > 0
      ? health.map((f) => `- [${f.ruleId}] ${f.relFile}:${f.line ?? 1} ${f.message}`).join("\n")
      : "No structural rot findings; please review large always-on rules for progressive disclosure.";
  await app.sendMessage({
    role: "user",
    content: [
      {
        type: "text",
        text: `Please help fix these CtxLatch context hygiene findings in this workspace:\n${summary}`,
      },
    ],
  });
  showToast("Sent findings to the active conversation.");
};

// Register handlers BEFORE connect() per SEP-1865 / Antigravity MCP Apps spec.
app.ontoolinput = () => {
  showToast("Scanning Turn-0 context across detected hosts...");
};

app.ontoolresult = (result) => {
  const structured = (result as { structuredContent?: PanelPayload }).structuredContent;
  if (structured?.report) {
    currentPayload = structured;
    showToast("");
    render(structured);
  }
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  const caps = app.getHostCapabilities();
  const hasChat = Boolean(caps?.message || caps?.updateModelContext);
  el<HTMLDivElement>("chat-actions").hidden = !hasChat;
  if (!caps?.message) el<HTMLButtonElement>("btn-ask-fix").hidden = true;
  if (!caps?.updateModelContext) el<HTMLButtonElement>("btn-attach").hidden = true;
}

void init();
