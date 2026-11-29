import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface StoredLead {
  id: string;
  runId?: string;
  version: "original" | "fixed";
  name: string;
  email: string;
  company: string;
  createdAt: string;
}

export interface LeadStorePayload {
  resetAt: string;
  runId?: string;
  leads: StoredLead[];
}

export type ReadLeadStoreResult =
  | { ok: true; storePath: string; resetAt: string; leads: StoredLead[] }
  | {
      ok: false;
      errorType: "missing" | "uninitialized" | "corrupt" | "read_error";
      storePath: string;
      error: string;
    };

export function sanitizeRunId(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function isIsolatedTestEnv(): boolean {
  return (
    process.env.ALLOW_STAND_RESET === "1" ||
    (!process.env.VERCEL && process.env.NODE_ENV !== "production")
  );
}

export function getLeadStorePath(runId?: string): string {
  const safeId = sanitizeRunId(runId);
  if (safeId && !process.env.AUDIT_STORE_PATH) {
    return path.join(os.tmpdir(), `pre-release-auditor-run-${safeId}.json`);
  }
  if (safeId && process.env.AUDIT_STORE_PATH) {
    const dir = path.dirname(process.env.AUDIT_STORE_PATH);
    return path.join(dir, `run-${safeId}.json`);
  }
  return process.env.AUDIT_STORE_PATH || path.join(os.tmpdir(), "pre-release-auditor-leads.json");
}

function writeStoreAtomic(filePath: string, payload: LeadStorePayload): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

export function resetLeadStore(runId?: string): LeadStorePayload {
  const safeId = sanitizeRunId(runId);
  const filePath = getLeadStorePath(safeId);
  const initial: LeadStorePayload = {
    resetAt: new Date().toISOString(),
    ...(safeId ? { runId: safeId } : {}),
    leads: [],
  };
  writeStoreAtomic(filePath, initial);
  return initial;
}

export function appendLead(
  input: Omit<StoredLead, "id" | "createdAt">,
  runId?: string
): StoredLead {
  const safeId = sanitizeRunId(runId ?? input.runId);
  const filePath = getLeadStorePath(safeId);
  const current = readLeadStore({ runId: safeId });
  const existing = current.ok ? current.leads : [];
  const next: StoredLead = {
    id: `lead_${existing.length + 1}`,
    createdAt: new Date().toISOString(),
    ...input,
    ...(safeId ? { runId: safeId } : {}),
  };
  const payload: LeadStorePayload = {
    resetAt: current.ok ? current.resetAt : new Date().toISOString(),
    ...(safeId ? { runId: safeId } : {}),
    leads: [...existing, next],
  };
  writeStoreAtomic(filePath, payload);
  return next;
}

export function readLeadStore(options?: {
  runId?: string;
  simulateReadError?: boolean;
}): ReadLeadStoreResult {
  const safeId = sanitizeRunId(options?.runId);
  const filePath = getLeadStorePath(safeId);
  if (options?.simulateReadError) {
    return {
      ok: false,
      errorType: "read_error",
      storePath: filePath,
      error: "Simulated isolated storage I/O timeout while reading lead records",
    };
  }
  try {
    if (!fs.existsSync(filePath)) {
      return {
        ok: false,
        errorType: "missing",
        storePath: filePath,
        error: "Изолированное тестовое хранилище не найдено или не было инициализировано",
      };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LeadStorePayload>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        ok: false,
        errorType: "corrupt",
        storePath: filePath,
        error: "Повреждённая структура файла тестового хранилища",
      };
    }
    if (!Array.isArray(parsed.leads)) {
      return {
        ok: false,
        errorType: "corrupt",
        storePath: filePath,
        error: "Malformed isolated lead storage schema (leads array missing)",
      };
    }
    if (typeof parsed.resetAt !== "string" || !parsed.resetAt.trim()) {
      return {
        ok: false,
        errorType: "uninitialized",
        storePath: filePath,
        error: "Хранилище не инициализировано перед запуском (отсутствует метка resetAt)",
      };
    }
    return {
      ok: true,
      storePath: filePath,
      resetAt: parsed.resetAt,
      leads: parsed.leads,
    };
  } catch (err) {
    return {
      ok: false,
      errorType: "corrupt",
      storePath: filePath,
      error: err instanceof Error ? err.message : "Failed to read isolated lead storage",
    };
  }
}
