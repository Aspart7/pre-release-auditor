import { NextResponse } from "next/server";
import { readBrowserResponse } from "@/lib/audit/browser-http";
import { auditPublicBrowserPage, type BrowserTransport } from "@/lib/audit/browser-runner";
import { browserNavigationPath } from "@/lib/audit/browser-scope";
import type { PublicBrowserResponse } from "@/lib/audit/browser-types";
import { parsePublicTarget, PublicAuditError, resolvePublicAddress, type PublicAddress } from "@/lib/audit/public-page";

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

/**
 * Create an SSRF-safe read-only transport for cross-origin static assets (CSS, images, fonts)
 * with per-hostname public IP resolution cache and up to 2 safe public redirects.
 */
function createSafeExternalAssetTransport(): BrowserTransport {
  const hostCache = new Map<string, Promise<PublicAddress>>();

  const resolveHost = (hostUrl: URL, deadline: AbortSignal): Promise<PublicAddress> => {
    const existing = hostCache.get(hostUrl.hostname);
    if (existing) return existing;
    if (hostCache.size >= 16) {
      return Promise.reject(new Error("external_host_limit"));
    }
    const p = resolvePublicAddress(hostUrl, AbortSignal.any([deadline, AbortSignal.timeout(2200)]));
    hostCache.set(hostUrl.hostname, p);
    return p;
  };

  return async (target, deadline, method, bytes) => {
    let current = parsePublicTarget(target.href);
    for (let hop = 0; hop < 3; hop++) {
      const addr = await resolveHost(current, deadline);
      const res = await readBrowserResponse(current, addr, deadline, method, bytes);
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        current = parsePublicTarget(res.headers.location, current);
        continue;
      }
      return res;
    }
    throw new Error("external_redirect_loop");
  };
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
    const externalTransport = createSafeExternalAssetTransport();
    const page = await auditPublicBrowserPage(
      origin,
      path,
      (target, deadline, method, bytes) => readBrowserResponse(target, address, deadline, method, bytes),
      externalTransport
    );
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
