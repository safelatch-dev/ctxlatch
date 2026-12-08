import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { normalizePosix, realpathSafe, toRelativeSafe } from "../config.js";
import type { BackupEntry } from "../types.js";

const MAX_BACKUPS_PER_WORKSPACE = 25;

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function getBackupDirs(dataDir: string) {
  const root = path.join(dataDir, "backups");
  return {
    root,
    blobsDir: path.join(root, "blobs"),
    indexFile: path.join(root, "index.json"),
  };
}

function loadIndex(dataDir: string): BackupEntry[] {
  const { indexFile } = getBackupDirs(dataDir);
  if (!fs.existsSync(indexFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(indexFile, "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as BackupEntry[]) : [];
  } catch {
    return [];
  }
}

function saveIndex(dataDir: string, entries: BackupEntry[]): void {
  const { root, indexFile } = getBackupDirs(dataDir);
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(indexFile, JSON.stringify(entries, null, 2) + "\n", "utf8");
}

export function createBackupSnapshot(params: {
  dataDir: string;
  workspaceRoot: string;
  action: string;
  summary: string;
  targetPaths: string[];
}): BackupEntry {
  const { dataDir, workspaceRoot, action, summary, targetPaths } = params;
  const resolvedWs = realpathSafe(workspaceRoot);
  const { blobsDir } = getBackupDirs(dataDir);
  fs.mkdirSync(blobsDir, { recursive: true });

  const id = `bk_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`;
  const files: BackupEntry["files"] = [];
  const seen = new Set<string>();

  for (const rawPath of targetPaths) {
    const absPath = path.resolve(rawPath);
    const key = absPath.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const relPath = toRelativeSafe(resolvedWs, absPath);
    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const content = fs.readFileSync(absPath);
      const hash = sha256Buffer(content);
      const blobFile = `${hash}.blob`;
      const blobPath = path.join(blobsDir, blobFile);
      if (!fs.existsSync(blobPath)) {
        fs.writeFileSync(blobPath, content);
      }
      files.push({ absPath, relPath, existed: true, sha256: hash, blobFile });
    } else {
      files.push({ absPath, relPath, existed: false });
    }
  }

  const entry: BackupEntry = {
    id,
    createdAt: new Date().toISOString(),
    workspaceRoot: resolvedWs,
    action,
    summary,
    files,
  };

  const all = loadIndex(dataDir);
  all.unshift(entry);

  // Retain at most MAX_BACKUPS_PER_WORKSPACE for this workspace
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

export function listBackups(dataDir: string, workspaceRoot?: string): BackupEntry[] {
  const all = loadIndex(dataDir);
  if (!workspaceRoot) return all;
  const normWs = normalizePosix(realpathSafe(workspaceRoot)).toLowerCase();
  return all.filter((e) => normalizePosix(e.workspaceRoot).toLowerCase() === normWs);
}

export interface UndoResult {
  ok: boolean;
  backupId?: string;
  summary?: string;
  restoredFiles: string[];
  removedNewFiles: string[];
  error?: string;
}

export function undoBackup(params: {
  dataDir: string;
  workspaceRoot: string;
  backupId?: string;
  dryRun?: boolean;
}): UndoResult {
  const { dataDir, workspaceRoot, backupId, dryRun } = params;
  const backups = listBackups(dataDir, workspaceRoot);
  if (backups.length === 0) {
    return {
      ok: false,
      restoredFiles: [],
      removedNewFiles: [],
      error: "No CtxLatch backups recorded for this workspace.",
    };
  }

  const target = backupId ? backups.find((b) => b.id === backupId) : backups[0];
  if (!target) {
    return {
      ok: false,
      restoredFiles: [],
      removedNewFiles: [],
      error: `Backup ID "${backupId}" not found for this workspace.`,
    };
  }

  const { blobsDir } = getBackupDirs(dataDir);
  const restoredFiles: string[] = [];
  const removedNewFiles: string[] = [];

  // Verify every blob SHA-256 before modifying any workspace file
  const verifiedBlobs = new Map<string, Buffer>();
  for (const f of target.files) {
    if (!f.existed) continue;
    if (!f.blobFile || !f.sha256) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Backup metadata missing blob hash for ${f.relPath}.`,
      };
    }
    const blobPath = path.join(blobsDir, f.blobFile);
    if (!fs.existsSync(blobPath)) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Backup blob missing on disk for ${f.relPath}.`,
      };
    }
    const buf = fs.readFileSync(blobPath);
    if (sha256Buffer(buf) !== f.sha256) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `SHA-256 integrity verification failed for ${f.relPath}; aborting undo.`,
      };
    }
    verifiedBlobs.set(f.absPath, buf);
  }

  for (const f of target.files) {
    if (fs.existsSync(f.absPath) && fs.lstatSync(f.absPath).isDirectory()) {
      return {
        ok: false,
        backupId: target.id,
        restoredFiles: [],
        removedNewFiles: [],
        error: `Target path ${f.relPath} is now a directory; refusing to overwrite during undo.`,
      };
    }
  }

  for (const f of target.files) {
    if (f.existed) {
      restoredFiles.push(f.relPath);
      if (!dryRun) {
        fs.mkdirSync(path.dirname(f.absPath), { recursive: true });
        fs.writeFileSync(f.absPath, verifiedBlobs.get(f.absPath)!);
      }
    } else {
      removedNewFiles.push(f.relPath);
      if (!dryRun && fs.existsSync(f.absPath)) {
        const st = fs.statSync(f.absPath);
        if (st.isFile()) {
          fs.unlinkSync(f.absPath);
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
    removedNewFiles,
  };
}
