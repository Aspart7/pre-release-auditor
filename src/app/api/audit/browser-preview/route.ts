import { NextResponse } from "next/server";
import { readBrowserResponse } from "@/lib/audit/browser-http";
import { auditPublicBrowserPage } from "@/lib/audit/browser-runner";
import { browserNavigationPath } from "@/lib/audit/browser-scope";
import type { BrowserAuditStage, BrowserProgressEvent, PublicBrowserResponse } from "@/lib/audit/browser-types";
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
  const targetPath = browserNavigationPath(url.href, origin);
  if (!targetPath) return respond({ ok: false, error: "restricted_url" }, 400);
  const path = targetPath;
  if (!reserve(request, url.hostname)) return respond({ ok: false, error: "busy" }, 429);
  async function check(progress?: (stage: BrowserAuditStage) => void): Promise<PublicBrowserResponse> {
    try {
      const address = await resolvePublicAddress(origin, AbortSignal.timeout(3000));
      const page = await auditPublicBrowserPage(origin, path, (target, deadline, method, bytes) =>
        readBrowserResponse(target, address, deadline, method, bytes), progress);
      return page.status === null ? { ok: false, error: "browser_unavailable" } : { ok: true, page };
    } catch (error) {
      if (error instanceof PublicAuditError && error.code === "restricted_url") {
        return { ok: false, error: "restricted_url" };
      }
      return { ok: false, error: "browser_unavailable" };
    } finally {
      running = false;
    }
  }
  if (request.headers.get("accept") !== "application/x-ndjson") {
    const data = await check();
    return respond(data, data.ok ? 200 : data.error === "restricted_url" ? 400 : 503);
  }
  let canceled = false;
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: BrowserProgressEvent) => {
        if (!canceled) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      };
      send({ result: await check((stage) => send({ stage })) });
      if (!canceled) controller.close();
    },
    cancel() { canceled = true; },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store, no-transform" } });
}
