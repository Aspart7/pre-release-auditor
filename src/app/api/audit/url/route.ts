import { NextResponse } from "next/server";
import { auditPublicPage, parsePublicTarget, PublicAuditError } from "@/lib/audit/public-page";
import type { PublicAuditErrorCode, PublicAuditResponse } from "@/lib/audit/public-page-types";

export const runtime = "nodejs";
export const maxDuration = 15;

const WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 9_000;
const counts = new Map<string, { count: number; expiresAt: number }>();
let running = 0;

function takeSlot(visitor: string, hostname: string): boolean {
  const now = Date.now();
  for (const [key, bucket] of counts) {
    if (bucket.expiresAt <= now) counts.delete(key);
  }
  if (running >= 4 || counts.size >= 512) return false;

  const visitorKey = `visitor:${visitor}`;
  const siteKey = `site:${hostname}`;
  if ((counts.get(visitorKey)?.count ?? 0) >= 8 || (counts.get(siteKey)?.count ?? 0) >= 4) return false;
  for (const key of [visitorKey, siteKey]) {
    const bucket = counts.get(key) ?? { count: 0, expiresAt: now + WINDOW_MS };
    bucket.count++;
    counts.set(key, bucket);
  }
  running++;
  return true;
}

function respond(data: PublicAuditResponse, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

async function readUrl(request: Request): Promise<string> {
  const reader = request.body?.getReader();
  if (!reader) throw new PublicAuditError("invalid_url");
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = "";
  try {
    for (;;) {
      const entry = await reader.read();
      if (entry.done) break;
      bytes += entry.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new PublicAuditError("invalid_url");
      }
      text += decoder.decode(entry.value, { stream: true });
    }
    const payload: unknown = JSON.parse(text + decoder.decode());
    if (payload && typeof payload === "object" && "url" in payload && typeof payload.url === "string") {
      return payload.url;
    }
  } catch {
    throw new PublicAuditError("invalid_url");
  } finally {
    reader.releaseLock();
  }
  throw new PublicAuditError("invalid_url");
}

const ERROR_STATUS: Record<PublicAuditErrorCode, number> = {
  invalid_url: 400,
  restricted_url: 400,
  dns_error: 422,
  timeout: 504,
  connection_error: 422,
  redirect_error: 422,
  busy: 429,
};

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") {
    return respond({ ok: false, error: "restricted_url" }, 403);
  }
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return respond({ ok: false, error: "invalid_url" }, 400);
  }

  let reserved = false;
  try {
    const target = parsePublicTarget(await readUrl(request));
    const visitor = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim().slice(0, 80) || "local";
    reserved = takeSlot(visitor, target.hostname);
    if (!reserved) return respond({ ok: false, error: "busy" }, 429);
    return respond({ ok: true, report: await auditPublicPage(target) });
  } catch (error) {
    const code = error instanceof PublicAuditError ? error.code : "connection_error";
    return respond({ ok: false, error: code }, ERROR_STATUS[code]);
  } finally {
    if (reserved) running--;
  }
}
