import { evaluateSessionStart, type HookInputPayload, type HookMode } from "./handler.js";

const rawMode = (process.argv[2] ?? "session-start").trim();
const mode: HookMode =
  rawMode === "claude-session-start" || rawMode === "cursor-session-start"
    ? rawMode
    : "session-start";

const chunks: Buffer[] = [];
process.stdin.on("data", (c) => chunks.push(typeof c === "string" ? Buffer.from(c) : c));
process.stdin.on("end", () => {
  let payload: HookInputPayload = {};
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        payload = parsed as HookInputPayload;
      }
    } catch {
      payload = {};
    }
  }

  try {
    const out = evaluateSessionStart(mode, payload);
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch {
    process.stdout.write("{}\n");
  }
});
process.stdin.resume();
