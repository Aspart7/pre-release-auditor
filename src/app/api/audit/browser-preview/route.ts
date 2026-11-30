import { NextResponse } from "next/server";
import { readBrowserResponse } from "@/lib/audit/browser-http";
import { auditPublicBrowserPage } from "@/lib/audit/browser-runner";
import { browserNavigationPath } from "@/lib/audit/browser-scope";
import type { PublicBrowserResponse } from "@/lib/audit/browser-types";
import { parsePublicTarget, PublicAuditError, resolvePublicAddress } from "@/lib/audit/public-page";

export const runtime = "nodejs";
export const maxDuration = 30;

const recent = new Map<string, number>();
let refreshAt = 0;
let running = false;

function reserve(request: Request, hostname: string) {
  if (running) return false;
  if (Date.now() >= refreshAt) {
    recent.clear();
    refreshAt = Date.now() + 60_000;
  }
  const visitor = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim().slice(0, 80) || "local";
  const keys = ["visitor:" + visitor, "site:" + hostname];
  if (recent.size >= 256 || keys.some((key) => (recent.get(key) ?? 0) >= 3)) return false;
  for (const key of keys) recent.set(key, (recent.get(key) ?? 0) + 1);
  running = true;
  return true;
}

function respond(data: PublicBrowserResponse, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin" && site !== "none") ||
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return respond({ ok: false, error: "restricted_url" }, 403);
  }
  let url: URL;
  try {
    const raw = await request.text();
    if (raw.length > 4000) return respond({ ok: false, error: "invalid_url" }, 400);
    const payload: unknown = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || !("url" in payload) || typeof payload.url !== "string") {
      return respond({ ok: false, error: "invalid_url" }, 400);
    }
    url = parsePublicTarget(payload.url);
  } catch (error) {
    return respond({ ok: false, error: error instanceof PublicAuditError && error.code === "restricted_url" ? "restricted_url" : "invalid_url" }, 400);
  }
  const origin = new URL(url.origin);
  const path = browserNavigationPath(url.href, origin);
  if (!path) return respond({ ok: false, error: "restricted_url" }, 400);
  if (!reserve(request, url.hostname)) return respond({ ok: false, error: "busy" }, 429);
  try {
    const address = await resolvePublicAddress(origin, AbortSignal.timeout(3000));
    const page = await auditPublicBrowserPage(origin, path, (target, deadline, method, bytes) =>
      readBrowserResponse(target, address, deadline, method, bytes), true);
    return respond({ ok: true, page });
  } catch (error) {
    if (error instanceof PublicAuditError && error.code === "restricted_url") {
      return respond({ ok: false, error: "restricted_url" }, 400);
    }
    return respond({ ok: false, error: "browser_unavailable" }, 503);
  } finally {
    running = false;
  }
}
