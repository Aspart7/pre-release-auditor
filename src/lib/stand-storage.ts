import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface StoredLead {
  id: string;
  version: "original" | "fixed";
  name: string;
  email: string;
  company: string;
  createdAt: string;
}

export interface LeadStorePayload {
  resetAt: string;
  leads: StoredLead[];
}

export type ReadLeadStoreResult =
  | { ok: true; storePath: string; resetAt: string; leads: StoredLead[] }
  | { ok: false; storePath: string; error: string };

export function getLeadStorePath(): string {
  return process.env.AUDIT_STORE_PATH || path.join(os.tmpdir(), "pre-release-auditor-leads.json");
}

export function resetLeadStore(): LeadStorePayload {
  const filePath = getLeadStorePath();
  const initial: LeadStorePayload = {
    resetAt: new Date().toISOString(),
    leads: [],
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(initial, null, 2), "utf8");
  return initial;
}

export function appendLead(input: Omit<StoredLead, "id" | "createdAt">): StoredLead {
  const filePath = getLeadStorePath();
  const current = readLeadStore();
  const existing = current.ok ? current.leads : [];
  const next: StoredLead = {
    id: `lead_${existing.length + 1}`,
    createdAt: new Date().toISOString(),
    ...input,
  };
  const payload: LeadStorePayload = {
    resetAt: current.ok ? current.resetAt : new Date().toISOString(),
    leads: [...existing, next],
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return next;
}

export function readLeadStore(options?: { simulateReadError?: boolean }): ReadLeadStoreResult {
  const filePath = getLeadStorePath();
  if (options?.simulateReadError) {
    return {
      ok: false,
      storePath: filePath,
      error: "Simulated isolated storage I/O timeout while reading lead records",
    };
  }
  try {
    if (!fs.existsSync(filePath)) {
      return { ok: true, storePath: filePath, resetAt: "not-reset-yet", leads: [] };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LeadStorePayload>;
    if (!Array.isArray(parsed.leads)) {
      return {
        ok: false,
        storePath: filePath,
        error: "Malformed isolated lead storage schema (leads array missing)",
      };
    }
    return {
      ok: true,
      storePath: filePath,
      resetAt: typeof parsed.resetAt === "string" ? parsed.resetAt : "",
      leads: parsed.leads,
    };
  } catch (err) {
    return {
      ok: false,
      storePath: filePath,
      error: err instanceof Error ? err.message : "Failed to read isolated lead storage",
    };
  }
}
