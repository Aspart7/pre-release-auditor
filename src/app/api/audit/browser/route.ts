import { NextResponse } from "next/server";
import { readBrowserResponse } from "@/lib/audit/browser-http";
import { auditBrowserPages } from "@/lib/audit/browser-runner";
import { browserNavigationPath, createBrowserProof } from "@/lib/audit/browser-scope";
import type { BrowserApiResponse, BrowserAuditError } from "@/lib/audit/browser-types";
import { parsePublicTarget, PublicAuditError, resolvePublicAddress } from "@/lib/audit/public-page";

export const runtime = "nodejs";
export const maxDuration = 45;

const attempts = new Map<string, number>();
let windowEnds = 0;
let running = false;

function reserve(request: Request): boolean {
  if (running) return false;
  const now = Date.now();
  if (now >= windowEnds) {
    attempts.clear();
    windowEnds = now + 60_000;
  }
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim().slice(0, 80) || "local";
  const count = attempts.get(ip) ?? 0;
  if (count >= 24 || attempts.size >= 256) return false;
  attempts.set(ip, count + 1);
  running = true;
  return true;
}

function respond(data: BrowserApiResponse, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function fail(error: BrowserAuditError, status: number) {
  return respond({ ok: false, error }, status);
}

export async function POST(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin" && site !== "none") ||
      request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return fail("restricted_url", 403);
  }
  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > 6000) return fail("invalid_url", 400);
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) return fail("invalid_url", 400);
    body = value as Record<string, unknown>;
  } catch {
    return fail("invalid_url", 400);
  }
  if (typeof body.url !== "string") return fail("invalid_url", 400);
  let target: URL;
  try { target = parsePublicTarget(body.url); } catch {
    return fail("invalid_url", 400);
  }
  if (target.protocol !== "https:") return fail("restricted_url", 400);
  const origin = new URL(target.origin);
  const initialPath = browserNavigationPath(target.href, origin);
  if (initialPath === null) return fail("restricted_url", 400);

  if (body.mode === "prepare") {
    const proof = createBrowserProof();
    return proof ? respond({ ok: true, proof, origin: origin.origin, initialPath }) : fail("browser_unavailable", 500);
  }
  if (body.mode !== "run" || typeof body.token !== "string" || !Array.isArray(body.paths) ||
      !body.paths.length || body.paths.length > 2) return fail("invalid_url", 400);
  const proof = createBrowserProof(body.token);
  if (!proof) return fail("proof_missing", 403);
  const paths = body.paths.map((path: unknown) =>
    typeof path === "string" && path.startsWith("/") ? browserNavigationPath(path, origin) : null);
  if (paths.some((path) => path === null)) return fail("restricted_url", 400);
  const uniquePaths = [...new Set(paths as string[])];
  if (!reserve(request)) return fail("busy", 429);
  try {
    const signal = AbortSignal.timeout(5000);
    const address = await resolvePublicAddress(origin, signal);
    const verify = await readBrowserResponse(new URL(proof.path, origin), address, signal, "GET", 512)
      .catch(() => null);
    if (verify?.status !== 200 || !/^text\/plain(?:\s*;|$)/i.test(verify.headers["content-type"] ?? "") ||
        verify.body.toString("utf8").trim() !== proof.content) {
      return fail("proof_missing", 403);
    }
    const pages = await auditBrowserPages(origin, uniquePaths, (url, deadline, method, bytes) =>
      readBrowserResponse(url, address, deadline, method, bytes));
    return respond({ ok: true, pages });
  } catch (error) {
    if (error instanceof PublicAuditError) return fail("restricted_url", 400);
    return fail("browser_unavailable", 503);
  } finally {
    running = false;
  }
}
