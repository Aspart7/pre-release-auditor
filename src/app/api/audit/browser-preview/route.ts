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
  const visitorKey = "visitor:" + visitor;
  const siteKey = "site:" + hostname;
  if (recent.size >= 256 || (recent.get(visitorKey) ?? 0) >= 8 || (recent.get(siteKey) ?? 0) >= 4) {
    return false;
  }
  recent.set(visitorKey, (recent.get(visitorKey) ?? 0) + 1);
  recent.set(siteKey, (recent.get(siteKey) ?? 0) + 1);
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

/**
 * Follow up to 4 canonical public redirects (e.g. apex -> www) with SSRF validation
 * so Chromium inspects the final resolved host directly instead of stopping at HTTP 301.
 */
async function resolveCanonicalTarget(
  initialUrl: URL,
  deadline: AbortSignal
): Promise<{ finalUrl: URL; address: PublicAddress }> {
  let current = initialUrl;
  let address = await resolvePublicAddress(current, deadline);
  const visited = new Set([current.href]);

  for (let hop = 0; hop < 4; hop++) {
    let res = await readBrowserResponse(current, address, deadline, "HEAD", 64 * 1024).catch(() => null);
    if (!res || res.status === 405 || res.status === 501) {
      res = await readBrowserResponse(current, address, deadline, "GET", 128 * 1024).catch(() => null);
    }
    if (!res || res.status < 300 || res.status >= 400 || !res.headers.location) {
      return { finalUrl: current, address };
    }
    const next = parsePublicTarget(res.headers.location, current);
    if (visited.has(next.href)) {
      return { finalUrl: current, address };
    }
    visited.add(next.href);
    current = next;
    address = await resolvePublicAddress(current, deadline);
  }
  return { finalUrl: current, address };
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
  const initialPath = browserNavigationPath(url.href, new URL(url.origin));
  if (!initialPath) return respond({ ok: false, error: "restricted_url" }, 400);
  if (!reserve(request, url.hostname)) return respond({ ok: false, error: "busy" }, 429);
  try {
    let finalUrl = url;
    let address: PublicAddress;
    try {
      const resolved = await resolveCanonicalTarget(url, AbortSignal.timeout(6000));
      finalUrl = resolved.finalUrl;
      address = resolved.address;
    } catch (canonErr) {
      if (canonErr instanceof PublicAuditError && canonErr.code === "restricted_url") {
        throw canonErr;
      }
      address = await resolvePublicAddress(url, AbortSignal.timeout(4000));
    }
    const origin = new URL(finalUrl.origin);
    const path = browserNavigationPath(finalUrl.href, origin);
    if (!path) return respond({ ok: false, error: "restricted_url" }, 400);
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
